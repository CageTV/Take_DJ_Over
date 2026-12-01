/* Track library: import files or whole folders, analyse, search, sort, load to a deck. */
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

    mount(el) {
      el.innerHTML = `
        <div class="lib-head">
          <span class="title">LIBRARY</span>
          <span class="lib-folder" data-ref="folder"></span>
          <input type="search" data-ref="search" placeholder="search tracks…" spellcheck="false">
          <button class="chip" data-act="import" title="Add audio or video files">IMPORT</button>
          <button class="chip" data-act="folder" title="Add every audio and video file in a folder, including subfolders">FOLDER</button>
          <button class="chip" data-act="restore" hidden title="Reload the folder you used last time">RESTORE</button>
          <button class="chip" data-act="demo">DEMO</button>
          <span class="lib-count" data-ref="count">0 tracks</span>
        </div>
        <div class="lib-table">
          <div class="lib-row head">
            <span>#</span>
            <span data-sort="name">TITLE</span>
            <span data-sort="bpm">BPM</span>
            <span>KEY</span>
            <span data-sort="duration">TIME</span>
            <span>LOAD</span>
          </div>
          <div class="lib-body" data-ref="list"></div>
        </div>`;

      this.el = el;
      this.listEl = el.querySelector('[data-ref="list"]');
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
            this.sortDir = 1;
          }
          this.render();
        })
      );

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
        this.render();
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
      this.restoreLibrary().then(() => this.restoreLastFolder());
      this.render();
    }

    // A folder is remembered by handle: reopening it costs one click (Chrome asks
    // for access again), and nothing is copied around behind the user's back.
    // The RESTORE chip shows exactly while there is a folder waiting to come back.
    rememberFolder(handle, name) {
      if (!handle || !handle.name) return;
      this.folderHandle = handle;
      this.setFolderLabel(name || handle.name);
      this.restoreEl.hidden = true;
      idbPut('handles', 'last', { handle, name: name || handle.name });
    }

    async restoreLastFolder() {
      const record = await idbGet('handles', 'last');
      if (!record || !record.handle) return;
      this.folderHandle = record.handle;
      this.setFolderLabel(record.name || record.handle.name);
      let granted = false;
      try {
        granted = (await record.handle.queryPermission({ mode: 'read' })) === 'granted';
      } catch (err) {}
      if (granted) {
        this.app.importFolderHandle(record.handle);
        return;
      }
      this.restoreEl.hidden = false;
      this.restoreEl.textContent = 'RESTORE ' + this.folder.toUpperCase();
      this.restoreEl.title = 'Reload ' + this.folder;
    }

    async restoreFolder() {
      const handle = this.folderHandle;
      if (!handle) return;
      try {
        const perm = await handle.requestPermission({ mode: 'read' });
        if (perm !== 'granted') {
          U.toast('No access to ' + handle.name, 'bad');
          return;
        }
      } catch (err) {
        U.toast('Could not reopen ' + handle.name, 'bad');
        return;
      }
      this.restoreEl.hidden = true;
      this.app.importFolderHandle(handle);
    }

    setFolderLabel(name) {
      this.folder = name || '';
      if (this.folderEl) {
        this.folderEl.textContent = this.folder;
        this.folderEl.title = this.folder ? 'Imported from ' + this.folder : '';
      }
    }

    async load(track, deckId) {
      const deck = this.app.decks[deckId];
      if (!deck) return;
      this.selected = track.id;
      this.render();
      try {
        await this.ensureBuffer(track);
        deck.load(track);
      } catch (err) {
        console.warn('[library] could not load', track.name, err);
        U.toast(
          'Could not read ' + track.name + (this.folder ? ' — press RESTORE to reopen ' + this.folder : ''),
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
      if (label) this.setFolderLabel(label);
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
      while (this.queue.length) {
        const file = this.queue.shift();
        done++;
        this.progress(done, total, file);
        try {
          await this.addFile(file, total > 4);
        } catch (err) {
          console.warn('[library] decode failed', file && file.name, err);
          U.toast(
            err && err.code === 'noconverter'
              ? 'Cannot open ' + (file ? file.name : 'file') + ' - runtime\\ffmpeg.exe is missing'
              : 'Could not decode ' + (file ? file.name : 'file'),
            'bad'
          );
        }
      }
      this.busy = false;
      this.batchTotal = 0;
      if (this.countEl) {
        this.countEl.classList.remove('busy');
        this.countEl.title = '';
      }
      this.render();
      if (total > 4) U.toast('Library ready — ' + this.tracks.length + ' tracks', 'ok');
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

    async addFile(file, quiet) {
      const ctx = this.app.engine.ctx;
      if (!ctx) throw new Error('audio engine not ready');
      const sig = file.name + '|' + file.size;
      const known = this.tracks.find((t) => t.sig === sig);
      if (known) {
        // Already analysed, this session or a previous one. Attach the file and
        // stop: no decode, no analysis, which is the whole point of the cache.
        known.file = file;
        if (file.rel) known.rel = file.rel;
        if (!quiet) U.toast('Already in the library: ' + known.name);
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
      if (!quiet) U.toast('Added ' + track.name + ' · ' + U.fmtBpm(track.bpm) + ' BPM', 'ok');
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
        name,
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
      this.render();
      this.trimMemory();
      this.saveLibrary();
      return track;
    }

    /* ------------------------------------------------------------ memory */

    // Rows keep their analysis, so a relaunch never decodes or analyses a folder
    // again. Only real files are kept: a demo track has nothing to reload.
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
          buffer: null,
          file: null,
          rel: r.rel || '',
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

    // A restored row has no File object. The remembered folder hands one back, one
    // path segment at a time, while the permission is still live; otherwise the
    // load fails and the RESTORE chip is the way back.
    async fileFor(track) {
      if (track.file) return track.file;
      if (!track.rel || !this.folderHandle) return null;
      let dir = this.folderHandle;
      const parts = track.rel.split('/');
      try {
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
        const file = await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
        file.rel = track.rel;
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
      U.toast('Reading ' + track.name + '…');
      if (track.video && !track.videoUrl) track.videoUrl = (await this.videoSource(file, false)).url;
      const buffer = await U.decodeAny(ctx, file, await file.arrayBuffer());
      track.buffer = buffer;
      track.bytes = buffer.length * buffer.numberOfChannels * 4;
      if (!track.duration) track.duration = buffer.duration;
      this._touch(track);
      this.trimMemory();
      return buffer;
    }

    /* -------------------------------------------------------------- list */

    visible() {
      let list = this.tracks;
      if (this.query) list = list.filter((t) => t.name.toLowerCase().includes(this.query));
      const dir = this.sortDir;
      const key = this.sortKey;
      list = list.slice().sort((a, b) => {
        if (key === 'bpm') return ((a.bpm || 0) - (b.bpm || 0)) * dir;
        if (key === 'duration') return (a.duration - b.duration) * dir;
        if (key === 'name') return a.name.localeCompare(b.name) * dir;
        return (a.added - b.added) * dir;
      });
      return list;
    }

    render() {
      if (!this.listEl) return;
      const list = this.visible();
      if (!this.busy) this.countEl.textContent = this.tracks.length + (this.tracks.length === 1 ? ' track' : ' tracks');
      if (!list.length) {
        this.listEl.innerHTML =
          '<div class="lib-empty">' +
          (this.tracks.length
            ? 'No tracks match that search.'
            : 'Library is empty.<br><b>Drop audio files or a whole music folder</b> on this window, hit <b>FOLDER</b> to scan a folder, or press <b>DEMO</b> for two synthesised test tracks.') +
          '</div>';
        return;
      }
      this.listEl.innerHTML = list
        .map((t, i) => {
          const sel = this.selected === t.id ? ' sel' : '';
          return (
            '<div class="track-row' + sel + '" data-id="' + t.id + '" draggable="true">' +
            '<span class="num">' + String(i + 1).padStart(2, '0') + '</span>' +
            '<span class="nm" title="' + esc(t.name) + '">' + (t.video ? '<i class="vidtag">VID</i>' : '') + esc(t.name) + '</span>' +
            '<span class="bpmv">' + (t.bpm ? U.fmtBpm(t.bpm) : '—') + '</span>' +
            '<span class="keyv">' + (t.keyName || '—') + '</span>' +
            '<span class="durv">' + U.fmtShort(t.duration) + '</span>' +
            '<span class="acts"><button data-load="A" class="a">A</button><button data-load="B" class="b">B</button></span>' +
            '</div>'
          );
        })
        .join('');
    }
  }

  DJ.Library = Library;
})();
