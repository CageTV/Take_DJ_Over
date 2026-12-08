// VIDEO STUDIO: open a film from anywhere on the PC (nothing is uploaded), pick the
// audio language, mark in/out points, and cut clips into a project folder. The
// clips then go straight into the DJ library to be mixed on the decks.
(() => {
  'use strict';
  const DJ = (window.DJ = window.DJ || {});
  const U = DJ.util;

  const HDR = { 'x-tdj-convert': '1' };
  const api = async (path, body) => {
    const res = await fetch(path, body === undefined ? { headers: HDR } : {
      method: 'POST',
      headers: { ...HDR, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'request failed (' + res.status + ')');
    return data;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtSize = (b) => (b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : (b / 1e6).toFixed(b >= 1e8 ? 0 : 1) + ' MB');
  const fmtT = (t, fps) => {
    t = Math.max(0, t || 0);
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = Math.floor(t % 60);
    const f = Math.floor((t % 1) * (fps || 25));
    const p = (n) => String(n).padStart(2, '0');
    return (h ? h + ':' : '') + p(m) + ':' + p(s) + '.' + p(f);
  };
  const safeName = (s) => String(s || '').replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

  class VideoStudioUI {
    constructor(app) {
      this.app = app;
      this.isOpen = false;
      this.file = null; // { path, name, size }
      this.meta = null; // from the proxy job: duration, fps, audio[]
      this.audio = 0;
      this.inT = null;
      this.outT = null;
      this.cuts = [];
      this.project = U.store.get('vsProject', 'My Project');
      this.opts = U.store.get('vsOpts', { mode: 'exact', height: 0, fade: 0, mute: false, toLib: true });
      this.dir = U.store.get('vsDir', '');
      this.busy = false;
      this.raf = 0;
      this.rangeEnd = null;
    }

    mount(el) {
      this.el = el;
      el.innerHTML =
        '<div class="vs">' +
        '<header class="vs-top">' +
        '<button class="chip back" data-act="close" title="Back to the DJ decks (Esc)">◀ BACK TO DJ</button>' +
        '<b class="vs-title">VIDEO STUDIO</b>' +
        '<label class="vs-proj">PROJECT <input data-ref="project" maxlength="60" spellcheck="false" title="Clips go in Video Projects/&lt;this name&gt;/Clips next to the app"></label>' +
        '<button class="chip" data-act="reveal" title="Open the project\'s Clips folder">OPEN CLIPS FOLDER</button>' +
        '<span class="vs-hint" data-ref="hint"></span>' +
        '</header>' +
        '<div class="vs-body">' +
        '<aside class="vs-col vs-files">' +
        '<div class="cap">FIND A VIDEO · any format ffmpeg reads</div>' +
        '<div class="vs-path" data-ref="path"></div>' +
        '<div class="vs-list" data-ref="list"></div>' +
        '</aside>' +
        '<section class="vs-col vs-main">' +
        '<div class="vs-stage"><video data-ref="video" playsinline preload="auto"></video><div class="vs-msg" data-ref="msg">Pick a video on the left.</div>' +
        '<div class="vs-prog" data-ref="prog" hidden><i></i></div></div>' +
        '<div class="vs-scrub" data-ref="scrub"><div class="vs-range" data-ref="range"></div><div class="vs-cuts" data-ref="cutbar"></div><div class="vs-head" data-ref="head"></div></div>' +
        '<div class="vs-bar">' +
        '<button class="tb" data-act="back10" title="Back 10 s (Shift+←)">⏪</button>' +
        '<button class="tb" data-act="fstep-" title="Back one frame (,)">◂|</button>' +
        '<button class="tb play" data-act="play" title="Play / pause (Space)">▶</button>' +
        '<button class="tb" data-act="fstep+" title="Forward one frame (.)">|▸</button>' +
        '<button class="tb" data-act="fwd10" title="Forward 10 s (Shift+→)">⏩</button>' +
        '<span class="vs-time" data-ref="time">00:00.00 / 00:00.00</span>' +
        '<span class="grow"></span>' +
        '<label class="vs-sel">AUDIO <select data-ref="audio" title="Language / track of the sound you hear and the clips keep"></select></label>' +
        '<label class="vs-sel">SPEED <select data-ref="speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></label>' +
        '</div>' +
        '<div class="vs-bar">' +
        '<button class="chip" data-act="setin" title="Set the IN point here (I)">SET IN</button><span class="vs-mark" data-ref="inl">—</span>' +
        '<button class="chip" data-act="setout" title="Set the OUT point here (O)">SET OUT</button><span class="vs-mark" data-ref="outl">—</span>' +
        '<span class="vs-mark" data-ref="durl"></span>' +
        '<button class="chip" data-act="playrange" title="Play just the marked part (P)">▶ PLAY RANGE</button>' +
        '<button class="chip hot" data-act="addcut" title="Add the marked part to the cut list (Enter)">+ ADD TO CUT LIST</button>' +
        '</div>' +
        '</section>' +
        '<aside class="vs-col vs-right">' +
        '<div class="cap">CUT LIST</div>' +
        '<div class="vs-cutlist" data-ref="cutlist"></div>' +
        '<div class="cap">EXPORT</div>' +
        '<div class="vs-opts">' +
        '<div class="vs-seg" data-ref="mode"><button data-v="exact" title="Frame-accurate: the clip starts exactly where you marked (re-encodes, slower)">EXACT CUT</button><button data-v="fast" title="Instant, but may start up to a few seconds early (copies the picture)">FAST CUT</button></div>' +
        '<label class="vs-sel">SIZE <select data-ref="height"><option value="0">original</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option></select></label>' +
        '<label class="vs-sel">FADE <select data-ref="fade"><option value="0">none</option><option value="0.5">0.5 s</option><option value="1">1 s</option><option value="2">2 s</option></select></label>' +
        '<label class="vs-chk"><input type="checkbox" data-ref="mute"> mute audio</label>' +
        '<label class="vs-chk"><input type="checkbox" data-ref="tolib"> add finished clips to the DJ library</label>' +
        '<div class="vs-note" data-ref="modenote"></div>' +
        '<button class="chip hot big" data-act="exportall">EXPORT ALL CUTS</button>' +
        '<div class="vs-prog" data-ref="eprog" hidden><i></i></div>' +
        '</div>' +
        '<div class="cap">CLIPS IN THIS PROJECT</div>' +
        '<div class="vs-clips" data-ref="clips"></div>' +
        '</aside>' +
        '</div></div>';
      const $ = (r) => el.querySelector('[data-ref="' + r + '"]');
      this.r = new Proxy({}, { get: (_, k) => $(k) });
      this.v = this.r.video;
      this.r.project.value = this.project;
      this.r.project.addEventListener('change', () => { U.store.set('vsProjectPinned', true); this.setProject(this.r.project.value); });
      this.r.height.value = String(this.opts.height);
      this.r.fade.value = String(this.opts.fade);
      this.r.mute.checked = !!this.opts.mute;
      this.r.tolib.checked = this.opts.toLib !== false;
      const saveOpts = () => {
        this.opts = {
          mode: this.opts.mode,
          height: Number(this.r.height.value),
          fade: Number(this.r.fade.value),
          mute: this.r.mute.checked,
          toLib: this.r.tolib.checked,
        };
        U.store.set('vsOpts', this.opts);
        this.paintOpts();
      };
      ['height', 'fade', 'mute', 'tolib'].forEach((k) => this.r[k].addEventListener('change', saveOpts));
      this.r.mode.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        this.opts.mode = b.dataset.v;
        saveOpts();
      });
      this.r.speed.addEventListener('change', () => { this.v.playbackRate = Number(this.r.speed.value); });
      this.r.audio.addEventListener('change', () => this.openFile(this.file, Number(this.r.audio.value)));
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-act]');
        if (b) this.act(b.dataset.act, b, e);
      });
      const scrub = this.r.scrub;
      const seekTo = (e) => {
        if (!this.meta) return;
        const r = scrub.getBoundingClientRect();
        this.v.currentTime = U.clamp((e.clientX - r.left) / r.width, 0, 1) * this.meta.duration;
        this.rangeEnd = null;
      };
      scrub.addEventListener('pointerdown', (e) => {
        scrub.setPointerCapture(e.pointerId);
        seekTo(e);
        scrub.onpointermove = seekTo;
      });
      scrub.addEventListener('pointerup', () => { scrub.onpointermove = null; });
      window.addEventListener('keydown', (e) => this.onKey(e));
      this.paintOpts();
      this.renderCuts();
    }

    /* ------------------------------------------------------------- open/close */

    open() {
      if (this.isOpen) return;
      this.isOpen = true;
      this.el.hidden = false;
      this.browse(this.dir);
      this.loadClips();
      this.loop();
    }

    close() {
      this.isOpen = false;
      this.el.hidden = true;
      this.v.pause();
      cancelAnimationFrame(this.raf);
    }

    act(a, btn) {
      const v = this.v;
      const fps = (this.meta && this.meta.fps) || 25;
      switch (a) {
        case 'close': this.close(); break;
        case 'play': if (this.meta) { this.rangeEnd = null; v.paused ? v.play().catch(() => {}) : v.pause(); } break;
        case 'back10': v.currentTime = Math.max(0, v.currentTime - 10); break;
        case 'fwd10': v.currentTime = Math.min(this.meta ? this.meta.duration : 0, v.currentTime + 10); break;
        case 'fstep-': v.pause(); v.currentTime = Math.max(0, v.currentTime - 1 / fps); break;
        case 'fstep+': v.pause(); v.currentTime += 1 / fps; break;
        case 'setin': if (this.meta) { this.inT = v.currentTime; if (this.outT != null && this.outT <= this.inT) this.outT = null; this.paintMarks(); } break;
        case 'setout': if (this.meta) { this.outT = v.currentTime; if (this.inT != null && this.inT >= this.outT) this.inT = null; this.paintMarks(); } break;
        case 'playrange': this.playRange(this.inT, this.outT); break;
        case 'addcut': this.addCut(); break;
        case 'exportall': this.exportAll(); break;
        case 'reveal': api('/vs/reveal', { project: this.project }).catch((e) => U.toast(e.message, 'bad')); break;
        case 'dir': this.browse(btn.dataset.path); break;
        case 'file': this.openFile({ path: btn.dataset.path, name: btn.dataset.name, size: Number(btn.dataset.size) }); break;
        case 'cutplay': { const c = this.cuts[Number(btn.dataset.i)]; if (c) this.playRange(c.start, c.end); break; }
        case 'cutdel': this.cuts.splice(Number(btn.dataset.i), 1); this.saveCuts(); this.renderCuts(); break;
        case 'cutexp': { const c = this.cuts[Number(btn.dataset.i)]; if (c) this.exportCuts([c]); break; }
        case 'cutgo': { const c = this.cuts[Number(btn.dataset.i)]; if (c) { v.currentTime = c.start; this.inT = c.start; this.outT = c.end; this.paintMarks(); } break; }
        case 'clipadd': this.clipToLibrary(btn.dataset.url, btn.dataset.name); break;
        default: break;
      }
    }

    onKey(e) {
      if (!this.isOpen) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
        if (e.code === 'Escape') e.target.blur();
        return;
      }
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      const map = {
        Escape: 'close', Space: 'play', KeyI: 'setin', KeyO: 'setout', KeyP: 'playrange', Enter: 'addcut',
        Comma: 'fstep-', Period: 'fstep+',
      };
      if (map[e.code]) { stop(); this.act(map[e.code], null); return; }
      if (e.code === 'ArrowLeft') { stop(); this.act(e.shiftKey ? 'back10' : 'fstep-', null); if (!e.shiftKey) return; }
      if (e.code === 'ArrowRight') { stop(); this.act(e.shiftKey ? 'fwd10' : 'fstep+', null); }
    }

    setProject(name) {
      this.project = safeName(name) || 'My Project';
      this.r.project.value = this.project;
      U.store.set('vsProject', this.project);
      this.loadClips();
    }

    /* ---------------------------------------------------------------- browser */

    async browse(path) {
      let d;
      const seq = (this.browseSeq = (this.browseSeq || 0) + 1);
      try {
        d = await api('/vs/browse?path=' + encodeURIComponent(path || ''));
      } catch (e) {
        if (path) return this.browse('');
        this.r.list.textContent = e.message;
        return;
      }
      if (seq !== this.browseSeq) return; // a newer click already answered
      this.dir = d.path;
      U.store.set('vsDir', d.path);
      const row = (cls, act, attrs, label, extra) =>
        '<button class="vs-row ' + cls + '" data-act="' + act + '" ' + attrs + '><span>' + esc(label) + '</span>' + (extra || '') + '</button>';
      let html = '';
      if (!d.path) {
        html += '<div class="cap">DRIVES</div>' + d.drives.map((x) => row('dir', 'dir', 'data-path="' + esc(x.path) + '"', '💽 ' + x.name)).join('');
        html += '<div class="cap">QUICK</div>' + d.quick.map((x) => row('dir', 'dir', 'data-path="' + esc(x.path) + '"', '📁 ' + x.name)).join('');
        this.r.path.textContent = 'This PC';
      } else {
        this.r.path.textContent = d.path;
        html += row('dir up', 'dir', 'data-path="' + esc(d.parent) + '"', '⬆ up');
        html += d.dirs.map((x) => row('dir', 'dir', 'data-path="' + esc(x.path) + '"', '📁 ' + x.name)).join('');
        html += d.files
          .map((x) => row('file', 'file', 'data-path="' + esc(x.path) + '" data-name="' + esc(x.name) + '" data-size="' + x.size + '"', '🎞 ' + x.name, '<em>' + fmtSize(x.size) + '</em>'))
          .join('');
        if (!d.dirs.length && !d.files.length) html += '<div class="vs-empty">No folders or videos here.</div>';
      }
      this.r.list.innerHTML = html;
      this.r.list.scrollTop = 0;
    }

    /* ------------------------------------------------------------------ video */

    message(t, progress) {
      this.r.msg.textContent = t || '';
      this.r.msg.hidden = !t;
      const p = this.r.prog;
      p.hidden = progress == null;
      if (progress != null) p.firstElementChild.style.width = Math.round(progress * 100) + '%';
    }

    async poll(job, onProgress) {
      let j = job;
      while (j.state === 'running') {
        await sleep(500);
        j = await api('/vs/job?id=' + j.id);
        onProgress && onProgress(j.progress);
      }
      if (j.state !== 'done') throw new Error(j.error || 'failed');
      return j.result;
    }

    async openFile(file, audioIdx) {
      if (!file || this.busy) return;
      const same = this.file && this.file.path === file.path;
      this.busy = true;
      this.v.pause();
      try {
        if (!same) {
          this.file = file;
          const auto = safeName(file.name.replace(/[._]+/g, ' ')).replace(/\s*(1080p|720p|2160p|480p|WEB.?DL|BluRay|x26[45]|H ?26[45]).*$/i, '').trim();
          if (!U.store.get('vsProjectPinned', false) || this.project === 'My Project') this.setProject(auto || 'My Project');
          this.cuts = U.store.get('vsCuts:' + file.path, []);
          this.inT = this.outT = null;
        }
        this.message('Preparing the preview of ' + file.name + '…', 0);
        const first = await api('/vs/proxy', { path: file.path, project: this.project, audio: Number.isInteger(audioIdx) ? audioIdx : undefined });
        const res = await this.poll(first, (p) => this.message('Preparing the preview (once per file and language)…', p));
        this.meta = res;
        this.audio = res.audioIndex;
        const at = same ? this.v.currentTime : 0;
        this.v.src = res.url;
        await new Promise((ok, bad) => {
          this.v.onloadedmetadata = ok;
          this.v.onerror = () => bad(new Error('Chrome could not play the preview'));
        });
        this.v.currentTime = Math.min(at, res.duration || at);
        this.v.playbackRate = Number(this.r.speed.value);
        this.fillAudio();
        this.message('');
        this.r.hint.textContent = file.name;
        this.renderCuts();
        this.paintMarks();
      } catch (e) {
        this.message('Could not open this video: ' + e.message);
        U.toast('Video Studio: ' + e.message, 'bad');
      } finally {
        this.busy = false;
      }
    }

    fillAudio() {
      const sel = this.r.audio;
      const a = this.meta.audio || [];
      sel.innerHTML =
        a.map((t) => '<option value="' + t.index + '">' + esc('#' + (t.index + 1) + ' · ' + (t.lang || '??') + ' · ' + t.codec + (t.channels ? ' ' + t.channels : '') + (t.title ? ' · ' + t.title : '')) + '</option>').join('') +
        '<option value="-1">no audio</option>';
      sel.value = String(this.audio);
    }

    loop() {
      cancelAnimationFrame(this.raf);
      const tick = () => {
        if (!this.isOpen) return;
        const v = this.v;
        if (this.meta) {
          if (this.rangeEnd != null && v.currentTime >= this.rangeEnd) { v.pause(); this.rangeEnd = null; }
          const d = this.meta.duration || 1;
          this.r.head.style.left = (v.currentTime / d) * 100 + '%';
          this.r.time.textContent = fmtT(v.currentTime, this.meta.fps) + ' / ' + fmtT(d, this.meta.fps);
          const pb = this.el.querySelector('.tb.play');
          if (pb) pb.textContent = v.paused ? '▶' : '❚❚';
        }
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    }

    playRange(a, b) {
      if (!this.meta || a == null || b == null || b <= a) { U.toast('Set an IN and an OUT point first', 'bad'); return; }
      this.v.currentTime = a;
      this.rangeEnd = b;
      this.v.play().catch(() => {});
    }

    /* ------------------------------------------------------------------ cuts */

    paintMarks() {
      const fps = (this.meta && this.meta.fps) || 25;
      this.r.inl.textContent = this.inT == null ? '—' : fmtT(this.inT, fps);
      this.r.outl.textContent = this.outT == null ? '—' : fmtT(this.outT, fps);
      this.r.durl.textContent = this.inT != null && this.outT != null ? 'length ' + fmtT(this.outT - this.inT, fps) : '';
      const d = (this.meta && this.meta.duration) || 1;
      const rg = this.r.range;
      if (this.inT != null && this.outT != null) {
        rg.style.display = 'block';
        rg.style.left = (this.inT / d) * 100 + '%';
        rg.style.width = ((this.outT - this.inT) / d) * 100 + '%';
      } else if (this.inT != null) {
        rg.style.display = 'block';
        rg.style.left = (this.inT / d) * 100 + '%';
        rg.style.width = '2px';
      } else {
        rg.style.display = 'none';
      }
      this.r.cutbar.innerHTML = this.cuts
        .map((c) => '<i style="left:' + (c.start / d) * 100 + '%;width:' + Math.max(0.3, ((c.end - c.start) / d) * 100) + '%"></i>')
        .join('');
    }

    saveCuts() {
      if (this.file) U.store.set('vsCuts:' + this.file.path, this.cuts);
    }

    addCut() {
      if (!this.meta) return;
      if (this.inT == null || this.outT == null || this.outT <= this.inT) {
        U.toast('Mark the part first: SET IN (I) then SET OUT (O)', 'bad');
        return;
      }
      const n = this.cuts.length + 1;
      this.cuts.push({ name: (this.project + ' ' + String(n).padStart(2, '0')).trim(), start: this.inT, end: this.outT });
      this.saveCuts();
      this.inT = this.outT = null;
      this.renderCuts();
      this.paintMarks();
    }

    renderCuts() {
      const fps = (this.meta && this.meta.fps) || 25;
      this.r.cutlist.innerHTML = this.cuts.length
        ? this.cuts
            .map((c, i) =>
              '<div class="vs-cut"><input value="' + esc(c.name) + '" data-i="' + i + '" maxlength="70" spellcheck="false">' +
              '<span>' + fmtT(c.start, fps) + ' → ' + fmtT(c.end, fps) + ' · ' + fmtT(c.end - c.start, fps) + '</span>' +
              '<div><button class="chip" data-act="cutgo" data-i="' + i + '" title="Show this cut in the timeline">GO</button>' +
              '<button class="chip" data-act="cutplay" data-i="' + i + '">▶</button>' +
              '<button class="chip hot" data-act="cutexp" data-i="' + i + '">EXPORT</button>' +
              '<button class="chip" data-act="cutdel" data-i="' + i + '" title="Remove from the list">✕</button></div></div>'
            )
            .join('')
        : '<div class="vs-empty">No cuts yet. Play to a spot, press I, play to the end of it, press O, then Enter.</div>';
      this.r.cutlist.querySelectorAll('input').forEach((inp) =>
        inp.addEventListener('change', () => {
          const c = this.cuts[Number(inp.dataset.i)];
          if (c) { c.name = safeName(inp.value) || c.name; inp.value = c.name; this.saveCuts(); }
        })
      );
      this.paintMarks();
    }

    paintOpts() {
      this.r.mode.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === this.opts.mode));
      const forced = this.opts.mode === 'fast' && (this.opts.height > 0 || this.opts.fade > 0);
      this.r.modenote.textContent =
        this.opts.mode === 'exact'
          ? 'Exact: starts on the very frame you marked.'
          : forced
            ? 'A size change or a fade needs a re-encode, so this export will be exact.'
            : 'Fast: instant and lossless, but the start snaps back to the nearest keyframe (up to a few seconds early).';
    }

    /* ----------------------------------------------------------------- export */

    exportAll() {
      if (!this.cuts.length) { U.toast('Nothing to export: add a cut first', 'bad'); return; }
      this.exportCuts(this.cuts.slice());
    }

    async exportCuts(list) {
      if (this.exporting || !this.file) return;
      this.exporting = true;
      const bar = this.r.eprog;
      let done = 0;
      try {
        for (const c of list) {
          bar.hidden = false;
          bar.firstElementChild.style.width = '0%';
          this.r.hint.textContent = 'Exporting ' + c.name + ' (' + (done + 1) + '/' + list.length + ')…';
          const job = await api('/vs/export', {
            path: this.file.path, project: this.project, name: c.name, start: c.start, end: c.end,
            audio: this.opts.mute ? -1 : this.audio, mode: this.opts.mode, height: this.opts.height, fade: this.opts.fade,
          });
          const out = await this.poll(job, (p) => { bar.firstElementChild.style.width = Math.round(p * 100) + '%'; });
          done++;
          if (this.opts.toLib) await this.clipToLibrary(out.url, out.name, true);
          U.toast('Clip saved: ' + out.name + ' (' + fmtSize(out.bytes) + ')', 'ok');
        }
      } catch (e) {
        U.toast('Export stopped: ' + e.message, 'bad');
      } finally {
        this.exporting = false;
        bar.hidden = true;
        this.r.hint.textContent = this.file ? this.file.name : '';
        this.loadClips();
      }
    }

    async clipToLibrary(url, name, quiet) {
      try {
        const blob = await (await fetch(url)).blob();
        const file = new File([blob], /\.mp4$/i.test(name) ? name : name + '.mp4', { type: 'video/mp4', lastModified: Date.now() });
        await this.app.library.addFile(file, !!quiet);
        if (!quiet) U.toast('Added to the DJ library: ' + name, 'ok');
      } catch (e) {
        U.toast('Could not add ' + name + ' to the library: ' + e.message, 'bad');
      }
    }

    async loadClips() {
      try {
        const d = await api('/vs/clips?project=' + encodeURIComponent(this.project));
        this.r.clips.innerHTML = d.clips.length
          ? d.clips
              .map((c) =>
                '<div class="vs-clip"><span title="' + esc(c.name) + '">' + esc(c.name) + '</span><em>' + fmtSize(c.bytes) +
                '</em><button class="chip" data-act="clipadd" data-url="' + esc(c.url) + '" data-name="' + esc(c.name) + '">ADD TO DJ</button></div>'
              )
              .join('')
          : '<div class="vs-empty">No clips yet in <b>' + esc(this.project) + '</b>.</div>';
      } catch (e) {
        this.r.clips.textContent = e.message;
      }
    }
  }

  DJ.VideoStudioUI = VideoStudioUI;
})();
