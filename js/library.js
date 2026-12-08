/* Track library: a VirtualDJ-style tree of folders, song tags and covers, analyse,
   search, sort, load to a deck. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // A whole music folder holds far more decoded audio than a browser tab can keep,
  // so every track keeps its waveform + tempo analysis (a few KB) and the audio
  // buffer is decoded again from the file when the track is loaded.
  const MAX_DECODED_BYTES = 600 * 1024 * 1024;
  const MAX_FILES_PER_DROP = 4000;

  // The last folder and the library itself live here: a page cannot reopen a path
  // by itself, but Chrome hands a stored directory handle back, and IndexedDB is
  // the only place a handle (or a few thousand waveform peaks) can live between
  // sessions without blowing the 5 MB localStorage cap.
  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('tdj-folders', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('handles')) db.createObjectStore('handles');
        if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(store, key, value) {
    try {
      const db = await idb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (err) {}
  }

  async function idbGet(store, key) {
    try {
      const db = await idb();
      const value = await new Promise((resolve) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
      db.close();
      return value;
    } catch (err) {
      return null;
    }
  }

  async function walkEntry(entry, out, depth) {
    if (!entry || out.length >= MAX_FILES_PER_DROP) return;
    if (entry.isFile) {
      await new Promise((resolve) => {
        entry.file(
          (file) => {
            out.push(file);
            resolve();
          },
          () => resolve()
        );
      });
      return;
    }
    if (!entry.isDirectory || depth > 8) return;
    const reader = entry.createReader();
    const readBatch = () =>
      new Promise((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries || []),
          () => resolve([])
        );
      });
    let batch = await readBatch();
    while (batch.length) {
      for (const child of batch) await walkEntry(child, out, depth + 1);
      batch = await readBatch();
    }
  }

  class Library {
    constructor(app) {
      this.app = app;
      this.folderHandle = null;
      this.tracks = [];
      this.query = '';
      this.sortKey = 'added';
      this.sortDir = 1;
      this.selected = null;
      this.seq = 0;
      this.queue = [];
      this.busy = false;
      this.recent = [];
      this.batchTotal = 0;
      this.folder = '';
      this.roots = []; // { id, name, handle, granted } - every folder in the tree
      this.node = 'all'; // tree selection
      this.open = {}; // expanded tree nodes
    }

    // Files from a drop, walking folders when the browser gives us entries.
    static async collectDrop(dt) {
      const items = dt && dt.items ? Array.from(dt.items) : [];
      const walkable = items.length && typeof items[0].webkitGetAsEntry === 'function';
      if (!walkable) return Array.from((dt && dt.files) || []);
      const out = [];
      for (const item of items) {
        try {
          await walkEntry(item.webkitGetAsEntry(), out, 0);
        } catch (err) {}
      }
      return out.length ? out : Array.from((dt && dt.files) || []);
    }

    /* ----------------------------------------------------------------- view */

    mount(el) {
      el.innerHTML = `
        <div class="lib-head">
          <span class="title">LIBRARY</span>
          <span class="lib-folder" data-ref="folder"></span>
          <input type="search" data-ref="search" placeholder="search title, artist, album…" spellcheck="false">
          <button class="chip" data-act="import" title="Add audio or video files">IMPORT</button>
          <button class="chip" data-act="folder" title="Add a music folder to the tree, subfolders included">+ FOLDER</button>
          <button class="chip" data-act="restore" hidden title="Give Chrome access to your folders again">RESTORE</button>
          <button class="chip" data-act="demo">DEMO</button>
          <span class="lib-count" data-ref="count">0 tracks</span>
        </div>
        <div class="lib-main">
          <nav class="lib-tree" data-ref="tree"></nav>
          <div class="lib-table">
            <div class="lib-row head">
              <span></span>
              <span data-sort="name">TITLE</span>
              <span data-sort="artist">ARTIST</span>
              <span data-sort="album">ALBUM</span>
              <span data-sort="bpm" class="r">BPM</span>
              <span class="r">KEY</span>
              <span data-sort="duration" class="r">TIME</span>
              <span data-sort="date" class="r">DATE</span>
              <span class="r">LOAD</span>
            </div>
            <div class="lib-body" data-ref="list"></div>
          </div>
        </div>`;

      this.el = el;
      this.listEl = el.querySelector('[data-ref="list"]');
      this.treeEl = el.querySelector('[data-ref="tree"]');
      this.countEl = el.querySelector('[data-ref="count"]');
      this.searchEl = el.querySelector('[data-ref="search"]');
      this.folderEl = el.querySelector('[data-ref="folder"]');

      el.querySelector('[data-act="import"]').addEventListener('click', () => this.app.pickFiles());
      el.querySelector('[data-act="folder"]').addEventListener('click', () => this.app.pickFolder());
      this.restoreEl = el.querySelector('[data-act="restore"]');
      this.restoreEl.addEventListener('click', () => this.restoreFolder());
      el.querySelector('[data-act="demo"]').addEventListener('click', () => this.app.loadDemo());
      this.searchEl.addEventListener('input', () => {
        this.query = this.searchEl.value.trim().toLowerCase();
        this.render();
      });
      U.$$('[data-sort]', el).forEach((h) =>
        h.addEventListener('click', () => {
          const key = h.dataset.sort;
          if (this.sortKey === key) this.sortDir *= -1;
          else {
            this.sortKey = key;
            this.sortDir = key === 'date' ? -1 : 1;
          }
          this.render();
        })
      );

      this.treeEl.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-remove]');
        if (rm) {
          e.stopPropagation();
          this.removeRoot(rm.dataset.remove);
          return;
        }
        const tog = e.target.closest('[data-toggle]');
        if (tog) {
          e.stopPropagation();
          const k = tog.dataset.toggle;
          this.open[k] = !this.open[k];
          this.renderTree();
          return;
        }
        const node = e.target.closest('[data-node]');
        if (!node) return;
        const id = node.dataset.node;
        const root = id.startsWith('root:') ? this.roots.find((r) => 'root:' + r.id === id) : null;
        if (root && !root.granted && root.handle) {
          this.grantRoot(root);
          return;
        }
        this.node = id;
        if (id.startsWith('root:') || id.startsWith('dir:')) this.open[id] = true;
        this.render();
      });

      this.listEl.addEventListener('click', (e) => {
        const row = e.target.closest('.track-row');
        if (!row) return;
        const track = this.tracks.find((t) => t.id === Number(row.dataset.id));
        if (!track) return;
        const loadBtn = e.target.closest('[data-load]');
        if (loadBtn) {
          this.load(track, loadBtn.dataset.load);
          return;
        }
        this.selected = track.id;
        this.renderRows();
      });

      this.listEl.addEventListener('dblclick', (e) => {
        const row = e.target.closest('.track-row');
        if (!row) return;
        const track = this.tracks.find((t) => t.id === Number(row.dataset.id));
        if (track) this.load(track, this.app.activeDeck);
      });

      // drag a track onto a deck or a remix pad
      this.listEl.addEventListener('dragstart', (e) => {
        const row = e.target.closest('.track-row');
        if (!row) return;
        const id = String(row.dataset.id);
        try {
          e.dataTransfer.setData('application/x-tdj-track', id);
          e.dataTransfer.setData('text/plain', id);
          e.dataTransfer.effectAllowed = 'copy';
        } catch (err) {}
      });

      // Rows first: a granted folder then re-attaches its files to rows that
      // already know their tempo, instead of analysing everything again.
      this.restoreLibrary().then(() => this.restoreRoots());
      this.render();
    }

    /* ---------------------------------------------------------- folders */

    // Every folder added stays in the tree with its own handle, so songs from
    // an earlier folder keep playing after another one is added. (One shared
    // handle was why changing folder left rows that could no longer open.)
    async addRoot(handle, name) {
      for (const r of this.roots) {
        try {
          if (r.handle && handle && (await r.handle.isSameEntry(handle))) {
            r.handle = handle;
            r.granted = true;
            this._saveRoots();
            return r.id;
          }
        } catch (err) {}
      }
      let id = name || (handle && handle.name) || 'Folder';
      let n = 2;
      while (this.roots.some((r) => r.id === id)) id = (name || 'Folder') + ' (' + n++ + ')';
      this.roots.push({ id, name: name || id, handle: handle || null, granted: true });
      this.open['root:' + id] = true;
      this._saveRoots();
      return id;
    }

    _saveRoots() {
      const list = this.roots.filter((r) => r.handle).map((r) => r.id);
      idbPut('handles', 'roots', list);
      this.roots.forEach((r) => {
        if (r.handle) idbPut('handles', 'root:' + r.id, { handle: r.handle, name: r.name });
      });
      this._updateRestoreChip();
    }

    // Reads a folder (all subfolders), drops rows whose files are gone, and
    // adds what is new. Used by + FOLDER, by RESTORE and on start-up.
    async importFolder(handle) {
      const id = await this.addRoot(handle, handle.name);
      this.node = 'root:' + id;
      U.toast('Reading ' + handle.name + '…');
      let files;
      try {
        files = await DJ.filesFromDirectory(handle, [], 0);
      } catch (err) {
        U.toast('Could not read ' + handle.name + ': ' + (err && err.message ? err.message : err), 'bad');
        return;
      }
      this._ingest(files, id, handle.name);
    }

    // The folder picker without a handle (older browsers): webkitRelativePath
    // starts with the folder's own name, which becomes the tree node.
    importFileList(files, top) {
      const id = top || 'Folder';
      if (!this.roots.some((r) => r.id === id)) this.roots.push({ id, name: id, handle: null, granted: true });
      this.open['root:' + id] = true;
      this.node = 'root:' + id;
      files.forEach((f) => {
        const rel = f.webkitRelativePath || f.name;
        f.rel = rel.split('/').slice(1).join('/') || f.name;
      });
      this._ingest(files, id, id);
    }

    _ingest(files, id, label) {
      const media = files.filter((f) => U.isMediaFile(f));
      // folder covers: cover / folder / front / album images, per subfolder
      const covers = {};
      files
        .filter((f) => /\.(jpe?g|png|webp)$/i.test(f.name))
        .sort((a, b) => (/^(cover|folder|front|album)/i.test(b.name) ? 1 : 0) - (/^(cover|folder|front|album)/i.test(a.name) ? 1 : 0))
        .forEach((img) => {
          const dir = (img.rel || '').split('/').slice(0, -1).join('/');
          if (!covers[dir]) covers[dir] = img;
        });
      const present = new Set();
      media.forEach((f) => {
        f.root = id;
        present.add(f.rel || f.name);
        f.cover = covers[(f.rel || '').split('/').slice(0, -1).join('/')] || null;
      });
      // rows of this folder whose file has gone from disk
      const before = this.tracks.length;
      this.tracks = this.tracks.filter((t) => t.root !== id || !t.rel || present.has(t.rel) || this.isPinned(t));
      const gone = before - this.tracks.length;
      if (gone) {
        this.saveLibrary();
        U.toast(gone + ' song' + (gone === 1 ? '' : 's') + ' no longer in ' + label + ' - removed from the list', 'ok');
      }
      this.render();
      if (!media.length) {
        U.toast('No audio or video in ' + label, 'bad');
        return;
      }
      this.addFiles(media, label);
    }

    async restoreRoots() {
      const ids = (await idbGet('handles', 'roots')) || [];
      // A library from before the tree had one remembered folder: it becomes
      // the first node, and its rows (which only had a path) are attached to it.
      if (!ids.length) {
        const last = await idbGet('handles', 'last');
        if (last && last.handle) {
          const id = last.name || last.handle.name;
          this.roots.push({ id, name: id, handle: last.handle, granted: false });
          this.tracks.forEach((t) => {
            if (t.rel && !t.root) t.root = id;
          });
          this._saveRoots();
          this.saveLibrary();
        }
      }
      for (const id of ids) {
        const rec = await idbGet('handles', 'root:' + id);
        if (!rec || !rec.handle) continue;
        if (!this.roots.some((r) => r.id === id)) this.roots.push({ id, name: rec.name || id, handle: rec.handle, granted: false });
      }
      for (const r of this.roots) {
        if (!r.handle) continue;
        try {
          r.granted = (await r.handle.queryPermission({ mode: 'read' })) === 'granted';
        } catch (err) {
          r.granted = false;
        }
        if (r.granted) this.importFolder(r.handle);
      }
      this._updateRestoreChip();
      this.render();
    }

    _updateRestoreChip() {
      if (!this.restoreEl) return;
      const locked = this.roots.filter((r) => r.handle && !r.granted);
      this.restoreEl.hidden = !locked.length;
      this.restoreEl.textContent = locked.length === 1 ? 'RESTORE ' + locked[0].name.toUpperCase() : 'RESTORE ' + locked.length + ' FOLDERS';
      this.restoreEl.title = 'Chrome asks once per folder: ' + locked.map((r) => r.name).join(', ');
    }

    async grantRoot(root) {
      try {
        const perm = await root.handle.requestPermission({ mode: 'read' });
        if (perm !== 'granted') {
          U.toast('No access to ' + root.name, 'bad');
          return false;
        }
      } catch (err) {
        U.toast('Could not reopen ' + root.name, 'bad');
        return false;
      }
      root.granted = true;
      this._updateRestoreChip();
      await this.importFolder(root.handle);
      return true;
    }

    // RESTORE: each click asks Chrome for the next folder that needs access.
    async restoreFolder() {
      const root = this.roots.find((r) => r.handle && !r.granted);
      if (root) await this.grantRoot(root);
    }

    removeRoot(id) {
      const root = this.roots.find((r) => r.id === id);
      if (!root) return;
      const n = this.tracks.filter((t) => t.root === id && !this.isPinned(t)).length;
      if (!window.confirm('Take "' + root.name + '" and its ' + n + ' song(s) out of the library?\n\nNothing is deleted from your disk.')) return;
      this.tracks = this.tracks.filter((t) => t.root !== id || this.isPinned(t));
      this.roots = this.roots.filter((r) => r.id !== id);
      idbPut('handles', 'root:' + id, null);
      this._saveRoots();
      if (this.node.indexOf(id) >= 0) this.node = 'all';
      this.saveLibrary();
      this.render();
    }

    // kept for callers from before the tree
    rememberFolder() {}

    setFolderLabel(name) {
      this.folder = name || '';
      if (this.folderEl) {
        this.folderEl.textContent = this.folder;
        this.folderEl.title = this.folder;
      }
    }

    async load(track, deckId) {
      const deck = this.app.decks[deckId];
      if (!deck) return;
      this.selected = track.id;
      this.renderRows();
      try {
        await this.ensureBuffer(track);
        deck.load(track);
      } catch (err) {
        console.warn('[library] could not load', track.name, err);
        const root = this.roots.find((r) => r.id === track.root);
        U.toast(
          'Could not read ' + this.displayTitle(track) +
            (root && !root.granted ? ' — click ' + root.name + ' in the tree (or RESTORE) to give Chrome access again' : ''),
          'bad'
        );
      }
    }

    async addFiles(files, label) {
      const list = Array.from(files || []).filter((f) => U.isMediaFile(f));
      if (!list.length) {
        U.toast(label ? 'No audio or video in ' + label : 'No audio or video in that drop', 'bad');
        return;
      }
      this.queue.push(...list);
      this.batchTotal += list.length;
      if (!this.busy) await this.drain();
      else this.progress(this.batchTotal - this.queue.length, this.batchTotal, null);
    }

    progress(done, total, file) {
      if (!this.countEl) return;
      this.countEl.classList.add('busy');
      this.countEl.textContent = done + '/' + total + (file ? ' · ' + file.name : '');
      this.countEl.title = file ? 'Analysing ' + file.name : '';
    }

    async drain() {
      this.busy = true;
      const total = this.batchTotal || this.queue.length;
      let done = Math.max(0, total - this.queue.length);
      let added = 0;
      while (this.queue.length) {
        const file = this.queue.shift();
        done++;
        this.progress(done, total, file);
        try {
          const before = this.tracks.length;
          await this.addFile(file, total > 4);
          if (this.tracks.length > before) added++;
        } catch (err) {
          console.warn('[library] decode failed', file && file.name, err);
          U.toast(
            err && err.code === 'noconverter'
              ? 'Cannot open ' + (file ? file.name : 'file') + ' - runtime\\ffmpeg.exe is missing'
              : 'Could not decode ' + (file ? file.name : 'file'),
            'bad'
          );
        }
        if (done % 10 === 0) this.render();
      }
      this.busy = false;
      this.batchTotal = 0;
      if (this.countEl) {
        this.countEl.classList.remove('busy');
        this.countEl.title = '';
      }
      this.render();
      if (total > 4 && added) U.toast('Library ready — ' + added + ' new, ' + this.tracks.length + ' tracks in all', 'ok');
    }

    // Chrome plays mp4/mov/webm itself. Everything else (mkv, avi, wmv, flv, mpg,
    // ts, vob...) is converted once and streamed back by the app. A URL does not
    // survive a restart, so this runs again the first time a restored video goes
    // on a deck.
    async videoSource(file, quiet) {
      const probe = await U.probeVideo(file);
      if (probe.ok) return { url: URL.createObjectURL(file), seconds: probe.seconds };
      if (!quiet) U.toast('Converting ' + file.name + ' — this can take a minute', 'ok');
      const made = await U.convertVideo(file);
      const check = await U.probeVideo(made.url);
      if (!check.ok) throw new Error('it converted, but Chrome still will not play it');
      return { url: made.url, seconds: check.seconds || 0 };
    }

    // Title, artist, album, genre, year and a cover thumbnail, from the file's
    // own tags, or the folder's cover image when the song has none.
    async readMeta(track, file) {
      if (!file || !DJ.readTags) return;
      const tags = await DJ.readTags(file);
      track.title = tags.title || track.title || '';
      track.artist = tags.artist || track.artist || '';
      track.album = tags.album || track.album || '';
      track.genre = tags.genre || track.genre || '';
      track.year = tags.year || track.year || '';
      if (!track.art) track.art = (await DJ.thumbFromBlob(tags.picture)) || (file.cover ? await DJ.thumbFromBlob(file.cover) : '');
      track.mtime = file.lastModified || track.mtime || 0;
      track.tagsRead = true;
    }

    async addFile(file, quiet) {
      const ctx = this.app.engine.ctx;
      if (!ctx) throw new Error('audio engine not ready');
      const sig = file.name + '|' + file.size;
      const known = this.tracks.find((t) => t.sig === sig && (!file.root || !t.root || t.root === file.root));
      if (known) {
        // Already analysed, this session or a previous one. Attach the file and
        // stop: no decode, no analysis, which is the whole point of the cache.
        known.file = file;
        if (file.rel) known.rel = file.rel;
        if (file.root) known.root = file.root;
        if (!known.tagsRead || !known.mtime) {
          await this.readMeta(known, file);
          if (!quiet) this.render();
        }
        if (!quiet) U.toast('Already in the library: ' + this.displayTitle(known));
        this.saveLibrary();
        return known;
      }
      const isVideo = U.isVideoFile(file);
      if (!quiet) U.toast((isVideo ? 'Opening ' : 'Analysing ') + file.name + '…');
      const source = isVideo ? await this.videoSource(file, quiet) : null;
      const videoUrl = source ? source.url : '';
      const videoSeconds = source ? source.seconds : 0;

      let buffer = null;
      if (!isVideo) {
        buffer = await U.decodeAny(ctx, file, null);
      } else {
        if (file.size <= 64 * 1024 * 1024) {
          try {
            buffer = await ctx.decodeAudioData((await file.arrayBuffer()).slice(0));
          } catch (err) {}
        }
        if (!buffer) {
          // ffmpeg pulls the audio out of containers Chrome cannot read.
          try {
            buffer = await ctx.decodeAudioData(await U.convertToWav(file));
          } catch (err) {}
        }
        if (!buffer) {
          // A clip with no audio still belongs on a deck: silent bed, real picture.
          buffer = ctx.createBuffer(2, Math.max(1, Math.round(ctx.sampleRate * (videoSeconds || 20))), ctx.sampleRate);
        }
      }
      const key = file.name + '|' + file.size + '|' + Math.round(buffer.duration);
      const existing = this.tracks.find((t) => t.key === key);
      if (existing) {
        if (!quiet) U.toast('Already in the library: ' + file.name);
        return existing;
      }
      const analysis = await DJ.analyse(buffer, null);
      const track = this._register({
        name: file.name.replace(/\.[^.]+$/, ''),
        key,
        buffer,
        file,
        video: isVideo,
        videoUrl: videoUrl || '',
        analysis,
        bpm: analysis.bpm,
        firstBeat: analysis.firstBeat,
        sig,
      });
      await this.readMeta(track, file);
      this.saveLibrary();
      if (!quiet) {
        this.render();
        U.toast('Added ' + this.displayTitle(track) + ' · ' + U.fmtBpm(track.bpm) + ' BPM', 'ok');
      }
      return track;
    }

    async addBuffer(buffer, name, key, bpm, firstBeat) {
      const existing = this.tracks.find((t) => t.key === key);
      if (existing) return existing;
      const analysis = await DJ.analyse(buffer, null);
      return this._register({
        name,
        key,
        buffer,
        analysis,
        bpm: bpm || analysis.bpm,
        firstBeat: firstBeat != null ? firstBeat : analysis.firstBeat,
      });
    }

    _register({ name, key, buffer, file, video, videoUrl, analysis, bpm, firstBeat, sig }) {
      const saved = U.store.get('track:' + key, null);
      const track = {
        id: ++this.seq,
        key,
        sig: sig || (file ? file.name + '|' + file.size : key),
        rel: (file && file.rel) || '',
        root: (file && file.root) || '',
        name,
        title: '',
        artist: '',
        album: '',
        genre: '',
        year: '',
        art: '',
        mtime: (file && file.lastModified) || 0,
        tagsRead: false,
        buffer,
        file: file || null,
        video: !!video,
        videoUrl: videoUrl || '',
        bytes: buffer ? buffer.length * buffer.numberOfChannels * 4 : 0,
        duration: buffer ? buffer.duration : 0,
        bpm: saved && saved.bpm ? saved.bpm : bpm || 0,
        firstBeat: saved && typeof saved.firstBeat === 'number' ? saved.firstBeat : firstBeat || 0,
        peaks: analysis.peaks,
        confidence: analysis.confidence,
        keyName: '',
        added: Date.now(),
      };
      this.tracks.push(track);
      this._touch(track);
      this.trimMemory();
      this.saveLibrary();
      return track;
    }

    /* ------------------------------------------------------------ memory */

    // Rows keep their analysis, tags and cover, so a relaunch never decodes or
    // analyses a folder again. Only real files are kept: a demo track has
    // nothing to reload.
    saveLibrary() {
      clearTimeout(this._saveTimer);
      this._saveTimer = setTimeout(() => {
        const rows = this.tracks
          .filter((t) => t.rel || t.file)
          .map((t) => ({
            sig: t.sig,
            key: t.key,
            name: t.name,
            rel: t.rel || '',
            root: t.root || '',
            title: t.title || '',
            artist: t.artist || '',
            album: t.album || '',
            genre: t.genre || '',
            year: t.year || '',
            art: t.art || '',
            mtime: t.mtime || 0,
            tagsRead: !!t.tagsRead,
            duration: t.duration,
            bpm: t.bpm,
            firstBeat: t.firstBeat,
            confidence: t.confidence,
            peaks: t.peaks,
            video: t.video,
            added: t.added,
          }));
        idbPut('tracks', 'all', rows);
      }, 400);
    }

    async restoreLibrary() {
      const rows = await idbGet('tracks', 'all');
      if (!rows || !rows.length) return;
      for (const r of rows) {
        if (!r.sig || !r.peaks) continue;
        this.tracks.push({
          id: ++this.seq,
          key: r.key,
          sig: r.sig,
          name: r.name,
          title: r.title || '',
          artist: r.artist || '',
          album: r.album || '',
          genre: r.genre || '',
          year: r.year || '',
          art: r.art || '',
          mtime: r.mtime || 0,
          tagsRead: !!r.tagsRead,
          buffer: null,
          file: null,
          rel: r.rel || '',
          root: r.root || '',
          video: !!r.video,
          videoUrl: '',
          bytes: 0,
          duration: r.duration || 0,
          bpm: r.bpm || 0,
          firstBeat: r.firstBeat || 0,
          peaks: r.peaks,
          confidence: r.confidence || 0,
          keyName: '',
          added: r.added || Date.now(),
        });
      }
      this.render();
      if (this.tracks.length) U.toast('Library restored — ' + this.tracks.length + ' tracks', 'ok');
    }

    // A restored row has no File object. Its own folder hands one back, one
    // path segment at a time, while Chrome's access to it is still live.
    async fileFor(track) {
      if (track.file) return track.file;
      const root = this.roots.find((r) => r.id === track.root);
      if (!track.rel || !root || !root.handle || !root.granted) return null;
      let dir = root.handle;
      const parts = track.rel.split('/');
      try {
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
        const file = await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
        file.rel = track.rel;
        file.root = track.root;
        track.file = file;
        return file;
      } catch (err) {
        return null;
      }
    }

    /* ------------------------------------------------------ decoded audio */

    _touch(track) {
      const i = this.recent.indexOf(track);
      if (i >= 0) this.recent.splice(i, 1);
      this.recent.push(track);
    }

    isPinned(track) {
      const app = this.app;
      if (app.decks && ((app.decks.A && app.decks.A.track === track) || (app.decks.B && app.decks.B.track === track))) {
        return true;
      }
      return !!(app.sampler && app.sampler.usesTrack && app.sampler.usesTrack(track.id));
    }

    trimMemory() {
      let total = 0;
      for (const t of this.tracks) if (t.buffer) total += t.bytes || 0;
      for (let i = 0; i < this.recent.length && total > MAX_DECODED_BYTES; i++) {
        const t = this.recent[i];
        if (!t || !t.buffer || this.isPinned(t)) continue;
        total -= t.bytes || 0;
        t.buffer = null;
      }
    }

    async ensureBuffer(track) {
      if (track.buffer) {
        this._touch(track);
        return track.buffer;
      }
      const file = await this.fileFor(track);
      if (!file) throw new Error('the audio file is no longer available');
      const ctx = this.app.engine.ctx;
      U.toast('Reading ' + this.displayTitle(track) + '…');
      if (track.video && !track.videoUrl) track.videoUrl = (await this.videoSource(file, false)).url;
      let buffer;
      if (track.video && file.size > 64 * 1024 * 1024) {
        // A film-sized file never goes through arrayBuffer(): ffmpeg pulls the audio out.
        buffer = await ctx.decodeAudioData(await U.convertToWav(file));
      } else {
        buffer = await U.decodeAny(ctx, file, await file.arrayBuffer());
      }
      track.buffer = buffer;
      track.bytes = buffer.length * buffer.numberOfChannels * 4;
      if (!track.duration) track.duration = buffer.duration;
      if (!track.tagsRead) this.readMeta(track, file).then(() => this.saveLibrary());
      this._touch(track);
      this.trimMemory();
      return buffer;
    }

    /* -------------------------------------------------------------- list */

    displayTitle(t) {
      return t.title || t.name;
    }

    inNode(t) {
      const n = this.node || 'all';
      if (n === 'all') return true;
      if (n === 'imported') return !t.root;
      if (n === 'videos') return !!t.video;
      if (n.startsWith('root:')) return t.root === n.slice(5);
      if (n.startsWith('dir:')) {
        const bar = n.indexOf('|');
        const root = n.slice(4, bar);
        const path = n.slice(bar + 1);
        return t.root === root && (t.rel || '').startsWith(path + '/');
      }
      return true;
    }

    visible() {
      let list = this.tracks.filter((t) => this.inNode(t));
      if (this.query) {
        const q = this.query;
        list = list.filter((t) =>
          [t.name, t.title, t.artist, t.album, t.genre].some((v) => v && v.toLowerCase().includes(q))
        );
      }
      const dir = this.sortDir;
      const key = this.sortKey;
      const txt = (a, b) => (a || '￿').localeCompare(b || '￿', undefined, { sensitivity: 'base', numeric: true });
      list = list.slice().sort((a, b) => {
        if (key === 'bpm') return ((a.bpm || 0) - (b.bpm || 0)) * dir;
        if (key === 'duration') return (a.duration - b.duration) * dir;
        if (key === 'name') return txt(this.displayTitle(a), this.displayTitle(b)) * dir;
        if (key === 'artist') return (txt(a.artist, b.artist) || txt(a.album, b.album) || txt(a.rel, b.rel)) * dir;
        if (key === 'album') return (txt(a.album, b.album) || txt(a.rel, b.rel)) * dir;
        if (key === 'date') return ((a.mtime || 0) - (b.mtime || 0)) * dir;
        return (a.added - b.added) * dir;
      });
      return list;
    }

    nodeLabel() {
      const n = this.node || 'all';
      if (n === 'all') return 'Collection';
      if (n === 'imported') return 'Imported files';
      if (n === 'videos') return 'Videos';
      if (n.startsWith('root:')) return n.slice(5);
      if (n.startsWith('dir:')) return n.slice(4).replace('|', ' / ');
      return '';
    }

    render() {
      if (!this.listEl) return;
      this.renderTree();
      this.renderRows();
    }

    renderTree() {
      if (!this.treeEl) return;
      const count = (fn) => this.tracks.filter(fn).length;
      const item = (id, icon, label, n, extra, depth, toggle) => {
        const sel = this.node === id ? ' sel' : '';
        return (
          '<div class="tree-item' + sel + '" data-node="' + esc(id) + '" style="--depth:' + (depth || 0) + '" title="' + esc(label) + '">' +
          (toggle
            ? '<span class="tree-tog" data-toggle="' + esc(id) + '">' + (this.open[id] ? '▾' : '▸') + '</span>'
            : '<span class="tree-tog"></span>') +
          '<span class="tree-ico ' + icon + '">' + ICONS[icon] + '</span>' +
          '<span class="tree-name">' + esc(label) + '</span>' +
          (extra || '') +
          '<span class="tree-n">' + n + '</span></div>'
        );
      };
      let html = item('all', 'all', 'Collection', this.tracks.length, '', 0, false);
      this.roots.forEach((r) => {
        const id = 'root:' + r.id;
        const rows = this.tracks.filter((t) => t.root === r.id);
        // subfolders from the rows' paths
        const dirs = {};
        rows.forEach((t) => {
          const parts = (t.rel || '').split('/').slice(0, -1);
          for (let i = 1; i <= parts.length; i++) {
            const p = parts.slice(0, i).join('/');
            dirs[p] = (dirs[p] || 0) + 1;
          }
        });
        const locked = r.handle && !r.granted;
        const extra =
          (locked ? '<span class="tree-lock" title="Click to give Chrome access again">🔒</span>' : '') +
          '<span class="tree-x" data-remove="' + esc(r.id) + '" title="Take this folder out of the library (nothing is deleted)">✕</span>';
        html += item(id, 'folder', r.name, rows.length, extra, 0, Object.keys(dirs).length > 0);
        if (this.open[id]) {
          const kids = (parent, depth) => {
            Object.keys(dirs)
              .filter((p) => (parent ? p.startsWith(parent + '/') && p.split('/').length === parent.split('/').length + 1 : !p.includes('/')))
              .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
              .forEach((p) => {
                const did = 'dir:' + r.id + '|' + p;
                const hasKids = Object.keys(dirs).some((q) => q.startsWith(p + '/'));
                html += item(did, 'sub', p.split('/').pop(), dirs[p], '', depth, hasKids);
                if (this.open[did]) kids(p, depth + 1);
              });
          };
          kids('', 1);
        }
      });
      const imported = count((t) => !t.root);
      if (imported) html += item('imported', 'imported', 'Imported files', imported, '', 0, false);
      const videos = count((t) => t.video);
      if (videos) html += item('videos', 'video', 'Videos', videos, '', 0, false);
      if (!this.roots.length) {
        html += '<div class="tree-hint">Add a music folder with <b>+ FOLDER</b> — every folder you add stays here.</div>';
      }
      this.treeEl.innerHTML = html;
      this.setFolderLabel(this.nodeLabel());
    }

    renderRows() {
      if (!this.listEl) return;
      const list = this.visible();
      if (!this.busy) {
        this.countEl.textContent =
          (list.length !== this.tracks.length ? list.length + ' of ' : '') +
          this.tracks.length + (this.tracks.length === 1 ? ' track' : ' tracks');
      }
      if (!list.length) {
        this.listEl.innerHTML =
          '<div class="lib-empty">' +
          (this.tracks.length
            ? this.query ? 'No tracks match that search.' : 'Nothing in ' + esc(this.nodeLabel()) + ' yet.'
            : 'Library is empty.<br><b>Drop audio files or a whole music folder</b> on this window, hit <b>+ FOLDER</b> to add a folder, or press <b>DEMO</b> for two synthesised test tracks.') +
          '</div>';
        return;
      }
      const onDeck = (t) =>
        (this.app.decks.A && this.app.decks.A.track === t ? ' on-a' : '') + (this.app.decks.B && this.app.decks.B.track === t ? ' on-b' : '');
      this.listEl.innerHTML = list
        .map((t) => {
          const sel = this.selected === t.id ? ' sel' : '';
          const title = this.displayTitle(t);
          const art = t.art
            ? '<img src="' + t.art + '" alt="">'
            : '<i style="--h:' + hue(t.album || t.artist || t.name) + '">' + esc((t.artist || title || '?').charAt(0).toUpperCase()) + '</i>';
          return (
            '<div class="track-row lib-row' + sel + onDeck(t) + '" data-id="' + t.id + '" draggable="true">' +
            '<span class="art">' + art + '</span>' +
            '<span class="nm" title="' + esc(title + (t.rel ? '\n' + t.rel : '')) + '">' + (t.video ? '<i class="vidtag">VID</i>' : '') + esc(title) + '</span>' +
            '<span class="ar" title="' + esc(t.artist || '') + '">' + esc(t.artist || '') + '</span>' +
            '<span class="al" title="' + esc(t.album || '') + '">' + esc(t.album || '') + '</span>' +
            '<span class="bpmv r">' + (t.bpm ? U.fmtBpm(t.bpm) : '—') + '</span>' +
            '<span class="keyv r">' + (t.keyName || '—') + '</span>' +
            '<span class="durv r">' + U.fmtShort(t.duration) + '</span>' +
            '<span class="datev r" title="File date">' + fmtDate(t.mtime) + '</span>' +
            '<span class="acts"><button data-load="A" class="a">A</button><button data-load="B" class="b">B</button></span>' +
            '</div>'
          );
        })
        .join('');
    }
  }

  const fmtDate = (ms) => {
    if (!ms) return '—';
    const d = new Date(ms);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const hue = (s) => {
    let h = 0;
    for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  };
  const ICONS = {
    all: '<svg viewBox="0 0 16 16"><path d="M6 2.5v7.6a2.4 2.4 0 1 0 1.4 2.2V5.2l5-1.2v4.6a2.4 2.4 0 1 0 1.4 2.2V1.4z"/></svg>',
    folder: '<svg viewBox="0 0 16 16"><path d="M1.5 3.5h4.6l1.5 1.6h6.9v8.4H1.5z"/></svg>',
    sub: '<svg viewBox="0 0 16 16"><path d="M1.5 3.5h4.6l1.5 1.6h6.9v8.4H1.5z"/></svg>',
    imported: '<svg viewBox="0 0 16 16"><path d="M7 1.5h2v6.2l2.3-2.3 1.4 1.4L8 11.5 3.3 6.8l1.4-1.4L7 7.7zM2 12.5h12v2H2z"/></svg>',
    video: '<svg viewBox="0 0 16 16"><path d="M1.5 3.5h9.5v9H1.5zM11.5 6.5l3-2v7l-3-2z"/></svg>',
  };

  // shared with app.js: reads a folder handle, subfolders included
  DJ.filesFromDirectory = async function filesFromDirectory(dir, out, depth, prefix) {
    out = out || [];
    const base = prefix ? prefix + '/' : '';
    if (!dir || depth > 8 || out.length > 8000) return out;
    for await (const handle of dir.values()) {
      if (handle.kind === 'file') {
        try {
          const file = await handle.getFile();
          file.rel = base + file.name;
          out.push(file);
        } catch (err) {}
      } else if (handle.kind === 'directory') {
        await filesFromDirectory(handle, out, depth + 1, base + handle.name);
      }
    }
    return out;
  };

  DJ.Library = Library;
})();
