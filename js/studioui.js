/* The STUDIO screen: transport, arrangement, instrument rack, note editors, mixer.
 * It is only a view of DJ.Studio (the song and its audio); everything audible goes
 * through that object. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;
  const S = DJ.SynthEngine;
  const BAR = 4;
  const HEAD = 176; // width of the track-header column
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const isBlack = (n) => [1, 3, 6, 8, 10].includes(n % 12);
  const noteName = (n) => NAMES[n % 12] + (Math.floor(n / 12) - 1);
  const clamp = U.clamp;
  const DRUMKEYS = {
    KeyZ: 0, KeyX: 1, KeyC: 2, KeyV: 3, KeyA: 4, KeyS: 5, KeyD: 6, KeyF: 7,
    KeyQ: 8, KeyW: 9, KeyE: 10, KeyR: 11, KeyT: 12, KeyY: 13, KeyU: 14, KeyI: 15,
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  class StudioUI {
    constructor(app, studio) {
      this.app = app;
      this.studio = studio;
      this.isOpen = false;
      this.ppb = U.store.get('studioPpb', 14); // arrangement zoom, pixels per beat
      this.ppbE = U.store.get('studioPpbE', 40); // editor zoom
      this.grid = U.store.get('studioGrid', 0.25);
      this.vel = 0.8;
      this.lastLen = 0.25;
      this.rack = U.store.get('studioRack', true);
      this.panels = {};
      this.meters = [];
      this.selNote = null;
      this.selPad = 0;
      this.raf = 0;
      this.mixSig = '';
      this.editKey = '';
    }

    /* ------------------------------------------------------------- skeleton */

    mount(el) {
      this.el = el;
      el.innerHTML =
        '<div class="st">' +
        '<header class="st-top">' +
        '<div class="st-title"><button class="chip back" data-act="close" title="Back to the DJ decks (Esc). The studio keeps playing.">◀ BACK TO DJ</button><b>STUDIO</b><input class="st-name" data-ref="name" maxlength="40" title="Song name"></div>' +
        '<div class="st-transport">' +
        '<button class="tbtn" data-act="rew" title="Back to the start (Home)">⏮</button>' +
        '<button class="tbtn" data-act="stop" title="Stop (press again to return to the start)">■</button>' +
        '<button class="tbtn play" data-act="play" title="Play / pause (Space)">▶</button>' +
        '<button class="tbtn rec" data-act="rec" title="Record the notes you play onto the selected track">●</button>' +
        '<button class="chip" data-act="loop" title="Loop the marked bars (drag on the ruler to mark them)">LOOP</button>' +
        '<button class="chip" data-act="click" title="Metronome">CLICK</button>' +
        '<button class="chip" data-act="quant" title="Snap recorded notes to the 1/16 grid">QUANT</button>' +
        '</div>' +
        '<div class="st-lcds"><span class="lcd" data-ref="pos" title="bar . beat . sixteenth">001.1.1</span>' +
        '<span class="lcd small" data-ref="time" title="minutes : seconds">0:00.0</span>' +
        '<label class="bpm">BPM <input data-ref="bpm" type="number" min="40" max="220" step="0.5"></label></div>' +
        '<div class="st-files">' +
        '<button class="chip" data-act="new" title="Start an empty song">NEW</button>' +
        '<button class="chip" data-act="demo" title="Load the example song">DEMO</button>' +
        '<button class="chip" data-act="save" title="Keep this song in the app under its name">SAVE</button>' +
        '<select data-ref="open" title="Open a saved song"></select>' +
        '<button class="chip" data-act="wav" title="Render the whole song to a WAV file">EXPORT WAV</button>' +
        '<button class="chip" data-act="json" title="Save the song as a file you can share">FILE ↓</button>' +
        '<button class="chip" data-act="load" title="Open a song file">FILE ↑</button>' +
        '<input data-ref="file" type="file" accept=".json,.tdjsong,application/json" hidden>' +
        '</div>' +
        '</header>' +
        '<div class="st-main">' +
        '<section class="st-work">' +
        '<div class="st-device" data-ref="device"></div>' +
        '<div class="st-arr"><div class="st-arr-bar">' +
        '<span class="cap">ARRANGEMENT</span><span class="grow"></span>' +
        '<span class="cap">BOUNCE</span><select data-ref="bsrc" title="What to turn into an audio loop"><option value="clip">selected clip</option><option value="loop">loop range</option></select>' +
        '<span class="cap">TO PAD</span><span class="bpads" data-ref="bpads"></span>' +
        '<button class="chip" data-act="bwav" title="Save the bounce as a WAV file">WAV</button>' +
        '<button class="chip" data-act="rack" title="Show or hide the instrument above">RACK</button>' +
        '<button class="chip" data-act="zo-" title="Zoom out">−</button><button class="chip" data-act="zo+" title="Zoom in">+</button>' +
        '<span class="hint">double-click a lane to make a clip · drag to move · drag the edge to resize · right-click to delete</span>' +
        '</div><div class="arr-scroll" data-ref="arr"></div></div>' +
        '<div class="st-edit" data-ref="edit"></div>' +
        '</section>' +
        '<aside class="st-mix" data-ref="mix"></aside>' +
        '</div></div>';

      const $ = (r) => el.querySelector('[data-ref="' + r + '"]');
      const bp = $('bpads');
      for (let i = 0; i < 8; i++) {
        const b = document.createElement('button');
        b.className = 'chip lp-pad';
        b.textContent = String(i + 1);
        b.title = 'Bounce to remix pad ' + (i + 1) + ' (the DJ pads)';
        b.addEventListener('click', () => this.bounce(i));
        bp.appendChild(b);
      }
      this.ref = { bsrc: $('bsrc'), name: $('name'), pos: $('pos'), time: $('time'), bpm: $('bpm'), open: $('open'), file: $('file'), device: $('device'), arr: $('arr'), edit: $('edit'), mix: $('mix') };

      el.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => this.act(b.dataset.act)));
      this.ref.name.addEventListener('change', () => { this.studio.song.name = this.ref.name.value.trim() || 'Untitled'; this.studio.emit('song'); });
      this.ref.bpm.addEventListener('change', () => this.studio.setBpm(this.ref.bpm.value));
      this.ref.open.addEventListener('change', () => {
        const v = this.ref.open.value;
        if (v) this.studio.openNamed(v);
        this.ref.open.value = '';
      });
      this.ref.file.addEventListener('change', () => this.importFile());

      this.studio.on((what, data) => this.onStudio(what, data));
      window.addEventListener('keydown', (e) => this.onKey(e), true);
    }

    act(a) {
      const s = this.studio;
      switch (a) {
        case 'rew': s.rewind(); break;
        case 'stop': s.recording = false; s.stop(); break;
        case 'play': s.toggle(); break;
        case 'rec':
          s.recording = !s.recording;
          if (s.recording && !s.playing) s.play();
          this.paintTransport();
          break;
        case 'loop': s.song.loop.on = !s.song.loop.on; s.emit('song'); break;
        case 'click': s.click = !s.click; U.store.set('studioClick', s.click); this.paintTransport(); break;
        case 'quant': s.quantize = !s.quantize; U.store.set('studioQuant', s.quantize); this.paintTransport(); break;
        case 'new': if (window.confirm('Start an empty song? The current one stays in your saved songs only if you pressed SAVE.')) s.newSong(); break;
        case 'demo': if (window.confirm('Load the example song? This replaces the song on screen.')) s.loadDemo(); break;
        case 'save': s.saveNamed(); this.fillOpen(); U.toast('Saved song: ' + s.song.name, 'ok'); break;
        case 'wav': this.exportWav(); break;
        case 'json': this.exportJson(); break;
        case 'load': this.ref.file.click(); break;
        case 'close': this.close(); break;
        case 'bwav': this.bounce(-1); break;
        case 'rack': this.rack = !this.rack; U.store.set('studioRack', this.rack); this.paintRack(); break;
        case 'zo-': this.ppb = clamp(this.ppb * 0.8, 5, 48); U.store.set('studioPpb', this.ppb); this.renderArr(); break;
        case 'zo+': this.ppb = clamp(this.ppb * 1.25, 5, 48); U.store.set('studioPpb', this.ppb); this.renderArr(); break;
        default:
      }
    }

    /* ---------------------------------------------------------- open/close */

    open() {
      const s = this.studio;
      if (!s.ensure()) U.toast('Audio is not ready yet - click anywhere in the app, then press STUDIO again');
      this.isOpen = true;
      this.el.hidden = false;
      document.body.classList.add('studio-open');
      if (this.app.synth) this.app.synth.setVisible(false);
      this.renderAll();
      this.fillOpen();
      this.loop();
    }

    close() {
      this.isOpen = false;
      this.el.hidden = true;
      document.body.classList.remove('studio-open');
      cancelAnimationFrame(this.raf);
      Object.keys(this.panels).forEach((k) => this.panels[k].setVisible(false));
      const tab = document.querySelector('.ptab.on');
      if (this.app.synth && tab) this.app.synth.setVisible(tab.dataset.pane === 'synth');
    }

    paintRack() {
      this.ref.device.classList.toggle('collapsed', !this.rack);
      const b = this.el.querySelector('[data-act="rack"]');
      if (b) b.classList.toggle('on', this.rack);
    }

    /* ------------------------------------------------------------- events */

    onStudio(what, data) {
      if (!this.isOpen) return;
      if (what === 'song') this.renderAll();
      else if (what === 'notes') { this.renderArr(); if (!this.editing) this.renderEditor(); }
      else if (what === 'mixer') this.syncMixer();
      else if (what === 'transport') this.paintTransport();
      else if (what === 'loaded') { this.panels = {}; this.selNote = null; this.renderAll(); }
    }

    renderAll() {
      const s = this.studio;
      if (!s.track(s.selTrack)) s.selTrack = s.song.tracks[0].id;
      const t = s.track(s.selTrack);
      if (s.selClip && !t.clips.some((c) => c.id === s.selClip)) s.selClip = null;
      if (!s.selClip && t.clips.length) s.selClip = t.clips[0].id;
      this.ref.name.value = s.song.name;
      this.ref.bpm.value = s.song.bpm;
      this.paintTransport();
      this.paintRack();
      this.renderArr();
      this.renderDevice();
      this.renderEditor();
      this.renderMixer();
    }

    fillOpen() {
      const sel = this.ref.open;
      sel.innerHTML = '<option value="">OPEN…</option>' + this.studio.savedNames().map((n) => '<option value="' + esc(n) + '">' + esc(n) + '</option>').join('');
    }

    paintTransport() {
      const s = this.studio;
      const q = (a) => this.el.querySelector('[data-act="' + a + '"]');
      q('play').classList.toggle('on', s.playing);
      q('rec').classList.toggle('on', s.recording);
      q('loop').classList.toggle('on', s.song.loop.on);
      q('click').classList.toggle('on', s.click);
      q('quant').classList.toggle('on', s.quantize);
    }

    /* -------------------------------------------------------------- keys */

    onKey(e) {
      if (!this.isOpen) return;
      if (e.metaKey || e.altKey) return;
      const typing = e.target && /input|select|textarea/i.test(e.target.tagName) && e.target.type !== 'range';
      e.stopPropagation(); // nothing reaches the DJ shortcuts while the studio is up
      if (e.code === 'Escape') { e.preventDefault(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); this.close(); return; }
      if (typing) return;
      const s = this.studio;
      if (e.code === 'Space') {
        e.preventDefault();
        if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();
        s.toggle();
        return;
      }
      if (e.code === 'Home') { e.preventDefault(); s.rewind(); return; }
      if ((e.code === 'Delete' || e.code === 'Backspace')) {
        e.preventDefault();
        if (this.selNote) this.deleteSelNote();
        else if (s.selClip) s.removeClip(s.selTrack, s.selClip);
        return;
      }
      if (e.ctrlKey && e.code === 'KeyD') {
        e.preventDefault();
        if (s.selClip) s.duplicateClip(s.selTrack, s.selClip);
        return;
      }
      if (e.ctrlKey) return;
      const t = s.track(s.selTrack);
      if (t && t.type === 'drums' && e.code in DRUMKEYS) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) this.hitPad(DRUMKEYS[e.code]);
      }
    }

    // MIDI from the controller layer, while the studio is up.
    midiMessage(type, d1, d2) {
      const t = this.studio.track(this.studio.selTrack);
      if (!t) return false;
      if (t.type === 'drums') {
        if (type === 0x90 && d2 > 0) {
          const pad = d1 >= 36 && d1 < 52 ? d1 - 36 : d1 % 16;
          this.hitPad(pad, d2 / 127);
          return true;
        }
        return false;
      }
      const p = this.panels[t.id];
      return p ? p.midiMessage(type, d1, d2) : false;
    }

    hitPad(i, vel) {
      const s = this.studio;
      const t = s.track(s.selTrack);
      if (!t || t.type !== 'drums') return;
      this.selPad = i;
      s.preview(t.id, i, vel == null ? 0.85 : vel);
      s.recNoteOn(t.id, i, vel == null ? 0.85 : vel);
      s.recNoteOff(t.id, i);
      const b = this.ref.device.querySelector('[data-pad="' + i + '"]');
      if (b) { b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 110); }
    }

    /* ------------------------------------------------------------ the loop */

    loop() {
      cancelAnimationFrame(this.raf);
      const tick = () => {
        if (!this.isOpen) return;
        this.frame();
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    }

    frame() {
      const s = this.studio;
      const b = s.currentBeat();
      const bar = Math.floor(b / BAR) + 1;
      this.ref.pos.textContent = String(bar).padStart(3, '0') + '.' + (Math.floor(b % BAR) + 1) + '.' + (Math.floor((b % 1) * 4) + 1);
      const sec = b * s.spb;
      this.ref.time.textContent = Math.floor(sec / 60) + ':' + (sec % 60).toFixed(1).padStart(4, '0');
      if (this.playhead) {
        const x = HEAD + b * this.ppb;
        this.playhead.style.transform = 'translateX(' + x.toFixed(1) + 'px)';
        if (s.playing) {
          const sc = this.ref.arr;
          if (x > sc.scrollLeft + sc.clientWidth - 30 || x < sc.scrollLeft + HEAD) sc.scrollLeft = Math.max(0, x - HEAD - 40);
        }
      }
      if (this.editHead) {
        const clip = s.clipOf(s.selTrack, s.selClip);
        const rel = clip ? b - clip.start : -1;
        const inside = clip && rel >= 0 && rel < clip.len;
        this.editHead.style.display = inside ? 'block' : 'none';
        if (inside) this.editHead.style.transform = 'translateX(' + (rel * this.ppbE).toFixed(1) + 'px)';
      }
      this.meters.forEach((m) => m.draw());
    }

    /* --------------------------------------------------------- arrangement */

    renderArr() {
      const s = this.studio;
      const song = s.song;
      const sc = this.ref.arr;
      const keepL = sc.scrollLeft;
      const keepT = sc.scrollTop;
      const ppb = this.ppb;
      const bars = Math.max(16, Math.ceil(s.songEndBeat() / BAR) + 4);
      const W = bars * BAR * ppb;
      const inner = U.h('<div class="arr-inner" style="width:' + (HEAD + W) + 'px"></div>');

      // ruler
      const ruler = U.h('<div class="arr-row ruler"><div class="arr-head"><span>TRACKS</span></div><div class="arr-lane"></div></div>');
      const rl = ruler.querySelector('.arr-lane');
      rl.style.width = W + 'px';
      let labels = '';
      for (let b = 0; b < bars; b++) labels += '<i style="left:' + b * BAR * ppb + 'px">' + (b + 1) + '</i>';
      rl.innerHTML = labels;
      inner.appendChild(ruler);
      this.bindRuler(rl);

      song.tracks.forEach((t) => {
        const row = U.h('<div class="arr-row' + (t.id === s.selTrack ? ' sel' : '') + '"></div>');
        const head = U.h(
          '<div class="arr-head" style="--tc:' + t.color + '">' +
          '<span class="tcol"></span>' +
          '<span class="tname" title="Double-click to rename">' + esc(t.name) + '</span>' +
          '<span class="ttype">' + (t.type === 'drums' ? 'DRUMS' : 'SYNTH') + '</span>' +
          '<button class="mini' + (t.mute ? ' on m' : '') + '" data-m="mute" title="Mute">M</button>' +
          '<button class="mini' + (t.solo ? ' on s' : '') + '" data-m="solo" title="Solo">S</button>' +
          '<button class="mini x" data-m="del" title="Remove this track">✕</button>' +
          '</div>'
        );
        head.addEventListener('pointerdown', (e) => {
          if (e.target.closest('button')) return;
          this.selectTrack(t.id);
        });
        head.querySelector('.tname').addEventListener('dblclick', () => {
          const n = window.prompt('Track name', t.name);
          if (n && n.trim()) { t.name = n.trim().slice(0, 24); s.emit('song'); }
        });
        head.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
          const m = b.dataset.m;
          if (m === 'del') {
            if (!t.clips.length || window.confirm('Remove track "' + t.name + '" and its clips?')) s.removeTrack(t.id);
          } else s.setMixer(t.id, m, !t[m]);
        }));
        row.appendChild(head);

        const lane = U.h('<div class="arr-lane" style="width:' + W + 'px"></div>');
        lane.style.backgroundSize = BAR * ppb + 'px 100%, ' + ppb + 'px 100%';
        lane.addEventListener('dblclick', (e) => {
          if (e.target !== lane) return;
          const x = e.clientX - lane.getBoundingClientRect().left;
          const start = Math.floor(x / ppb / BAR) * BAR;
          const c = s.addClip(t.id, start, BAR * 2);
          if (!c) U.toast('There is already a clip there');
        });
        lane.addEventListener('pointerdown', (e) => { if (e.target === lane) this.selectTrack(t.id); });
        t.clips.forEach((c) => lane.appendChild(this.clipEl(t, c)));
        row.appendChild(lane);
        inner.appendChild(row);
      });

      const add = U.h('<div class="arr-add"><button class="chip" data-add="synth">+ SYNTH TRACK</button><button class="chip" data-add="drums">+ DRUM TRACK</button></div>');
      add.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => s.addTrack(b.dataset.add)));
      inner.appendChild(add);

      const L = song.loop;
      this.loopEl = U.h('<div class="arr-loop' + (L.on ? '' : ' off') + '"></div>');
      this.loopEl.style.left = HEAD + L.start * ppb + 'px';
      this.loopEl.style.width = (L.end - L.start) * ppb + 'px';
      inner.appendChild(this.loopEl);
      this.playhead = U.h('<div class="arr-playhead"></div>');
      inner.appendChild(this.playhead);

      sc.innerHTML = '';
      sc.appendChild(inner);
      sc.scrollLeft = keepL;
      sc.scrollTop = keepT;
    }

    selectTrack(id) {
      const s = this.studio;
      if (s.selTrack === id) return;
      s.selTrack = id;
      const t = s.track(id);
      s.selClip = t.clips.length ? t.clips[0].id : null;
      this.selNote = null;
      this.renderArr();
      this.renderDevice();
      this.renderEditor();
      this.syncMixer();
    }

    clipEl(t, c) {
      const s = this.studio;
      const ppb = this.ppb;
      const el = U.h(
        '<div class="clip' + (c.id === s.selClip ? ' sel' : '') + '" style="--tc:' + t.color + ';left:' + c.start * ppb + 'px;width:' + c.len * ppb + 'px">' +
        '<canvas></canvas><span class="clabel">' + Math.round(c.len / BAR * 10) / 10 + ' bar' + (c.len === BAR ? '' : 's') + '</span><i class="edge"></i></div>'
      );
      this.drawClip(el.querySelector('canvas'), t, c);
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); s.removeClip(t.id, c.id); });
      el.addEventListener('pointerdown', (e) => this.clipDown(e, t, c, el));
      return el;
    }

    drawClip(cv, t, c) {
      const w = Math.max(2, Math.round(c.len * this.ppb));
      const h = 34;
      cv.width = w;
      cv.height = h;
      const g = cv.getContext('2d');
      g.fillStyle = t.color;
      if (!c.notes.length) return;
      let lo = 127;
      let hi = 0;
      c.notes.forEach((n) => { lo = Math.min(lo, n.n); hi = Math.max(hi, n.n); });
      if (t.type === 'drums') { lo = 0; hi = 15; }
      const span = Math.max(11, hi - lo + 1);
      const rh = Math.max(1.5, Math.min(4, (h - 4) / span));
      c.notes.forEach((n) => {
        if (n.t >= c.len) return;
        const y = 2 + (hi - n.n) * ((h - 4 - rh) / Math.max(1, span - 1));
        g.globalAlpha = 0.5 + 0.5 * n.v;
        g.fillRect(n.t * this.ppb, y, Math.max(1.5, Math.min(n.d, c.len - n.t) * this.ppb - 0.5), rh);
      });
    }

    clipDown(e, t, c, el) {
      if (e.button !== 0) return;
      e.stopPropagation();
      const s = this.studio;
      s.selTrack = t.id;
      s.selClip = c.id;
      this.selNote = null;
      const rect = el.getBoundingClientRect();
      const edge = e.clientX > rect.right - 8;
      const x0 = e.clientX;
      const orig = { start: c.start, len: c.len };
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
      let moved = false;
      const move = (ev) => {
        const dx = (ev.clientX - x0) / this.ppb;
        if (Math.abs(ev.clientX - x0) > 3) moved = true;
        if (!moved) return;
        const snap = ev.shiftKey ? 1 : BAR;
        if (edge) {
          const len = Math.max(snap === 1 ? 1 : BAR, Math.round((orig.len + dx) / snap) * snap);
          if (s.clipFree(t.id, c.id, c.start, len)) { c.len = len; el.style.width = len * this.ppb + 'px'; }
        } else {
          const st = Math.max(0, Math.round((orig.start + dx) / snap) * snap);
          if (s.clipFree(t.id, c.id, st, c.len)) { c.start = st; el.style.left = st * this.ppb + 'px'; }
        }
      };
      const up = (ev) => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        try { el.releasePointerCapture(ev.pointerId); } catch (err) { /* released */ }
        if (moved) s.emit('song');
        else { this.renderArr(); this.renderDevice(); this.renderEditor(); this.syncMixer(); }
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }

    bindRuler(lane) {
      const s = this.studio;
      lane.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const r = lane.getBoundingClientRect();
        const beatAt = (ev) => Math.max(0, (ev.clientX - r.left) / this.ppb);
        const x0 = e.clientX;
        const b0 = beatAt(e);
        let dragged = false;
        try { lane.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
        const move = (ev) => {
          if (Math.abs(ev.clientX - x0) < 5) return;
          dragged = true;
          const a = Math.floor(Math.min(b0, beatAt(ev)) / BAR) * BAR;
          const z = Math.max(a + BAR, Math.ceil(Math.max(b0, beatAt(ev)) / BAR) * BAR);
          s.song.loop.start = a;
          s.song.loop.end = z;
          s.song.loop.on = true;
          this.loopEl.style.left = HEAD + a * this.ppb + 'px';
          this.loopEl.style.width = (z - a) * this.ppb + 'px';
          this.loopEl.classList.remove('off');
        };
        const up = (ev) => {
          lane.removeEventListener('pointermove', move);
          lane.removeEventListener('pointerup', up);
          try { lane.releasePointerCapture(ev.pointerId); } catch (err) { /* released */ }
          if (dragged) s.emit('song');
          else s.seek(Math.round(b0 * 4) / 4);
        };
        lane.addEventListener('pointermove', move);
        lane.addEventListener('pointerup', up);
      });
    }

    /* ------------------------------------------------------------- devices */

    renderDevice() {
      const s = this.studio;
      const t = s.track(s.selTrack);
      const dev = this.ref.device;
      Object.keys(this.panels).forEach((k) => this.panels[k].setVisible(false));
      dev.innerHTML = '';
      this.paintRack();
      if (!t) return;
      if (t.type === 'synth') {
        let p = this.panels[t.id];
        if (!p) {
          const id = t.id;
          p = new DJ.SynthPanel(this.app, {
            getPatch: () => s.track(id).patch,
            getName: () => s.track(id).patchName || '',
            getEngine: () => { const g = s.ensure(); return g && g.strips[id] ? g.strips[id].inst : null; },
            onChange: (k, v) => s.setPatch(id, k, v),
            onReplace: (patch, name) => { s.replacePatch(id, patch); s.track(id).patchName = name; },
            onNote: (on, note, vel) => { if (on) s.recNoteOn(id, note, vel); else s.recNoteOff(id, note); },
          });
          const host = document.createElement('div');
          host.className = 'st-synth';
          dev.appendChild(host);
          p.mount(host);
          p.host = host;
          this.panels[id] = p;
        } else dev.appendChild(p.host);
        p.setVisible(true);
      } else {
        dev.appendChild(this.drumDevice(t));
      }
    }

    drumDevice(t) {
      const s = this.studio;
      const root = U.h('<div class="st-drums"><div class="dr-pads"></div><div class="dr-side"></div></div>');
      const pads = root.querySelector('.dr-pads');
      const side = root.querySelector('.dr-side');
      const P = DJ.DrumKit.PADS;
      // Pad 1 sits bottom-left, like a hardware pad grid.
      for (let row = 3; row >= 0; row--) {
        for (let col = 0; col < 4; col++) {
          const i = row * 4 + col;
          const b = U.h('<button class="dpad' + (i === this.selPad ? ' sel' : '') + '" data-pad="' + i + '"><span class="dn">' + P[i].name + '</span><span class="dk">' + P[i].key + '</span></button>');
          b.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            this.hitPad(i, 0.35 + 0.65 * clamp((e.clientY - b.getBoundingClientRect().top) / b.offsetHeight, 0, 1));
            this.paintPadSide(side, t);
            pads.querySelectorAll('.dpad').forEach((x) => x.classList.toggle('sel', Number(x.dataset.pad) === i));
          });
          pads.appendChild(b);
        }
      }
      this.paintPadSide(side, t);
      return root;
    }

    paintPadSide(side, t) {
      const i = this.selPad;
      const pad = t.pads[i];
      side.innerHTML = '<h4>' + esc(DJ.DrumKit.PADS[i].name) + '</h4><div class="syn-row"></div><p class="dr-note">Play the pads with the keys shown on them, a MIDI keyboard (notes 36-51), or click. With ● armed they record into this track.</p>';
      const row = side.querySelector('.syn-row');
      const knob = (key, label, min, max, fmt) => {
        const cell = U.h('<div class="syn-cell"><span class="syn-cap">' + label + '</span></div>');
        const k = new DJ.Knob({ min, max, value: pad[key], default: key === 'tune' ? 0 : 1, size: 40, bipolar: key === 'tune', format: fmt, onChange: (v) => s2.setPad(t.id, i, key, v) });
        cell.appendChild(k.el);
        row.appendChild(cell);
      };
      const s2 = this.studio;
      knob('tune', 'Tune', -12, 12, (v) => (v > 0 ? '+' : '') + v.toFixed(1) + 'st');
      knob('decay', 'Decay', 0.4, 2, (v) => Math.round(v * 100) + '%');
      knob('level', 'Level', 0, 1.5, (v) => Math.round(v * 100) + '%');
    }

    /* -------------------------------------------------------------- editor */

    renderEditor() {
      const s = this.studio;
      const ed = this.ref.edit;
      const t = s.track(s.selTrack);
      const clip = t ? s.clipOf(t.id, s.selClip) : null;
      this.rollTop = this.rollEl ? this.rollEl.scrollTop : this.rollTop;
      this.rollLeft = this.rollEl ? this.rollEl.scrollLeft : this.rollLeft;
      this.rollEl = null;
      this.editHead = null;
      if (!clip) {
        ed.innerHTML = '<div class="ed-empty">' + (t && t.clips.length
          ? 'Click a clip in the arrangement to edit its notes.'
          : 'No clip yet on "' + esc(t ? t.name : '') + '". Double-click an empty spot on its lane to make one, then draw notes here.') + '</div>';
        return;
      }
      const drums = t.type === 'drums';
      ed.innerHTML =
        '<div class="ed-bar">' +
        '<span class="cap">' + (drums ? 'STEP EDITOR' : 'PIANO ROLL') + ' · ' + esc(t.name) + ' · bar ' + (clip.start / BAR + 1) + ', ' + clip.len / BAR + ' bar' + (clip.len === BAR ? '' : 's') + '</span><span class="grow"></span>' +
        (drums ? '' : '<label>GRID <select data-e="grid"><option value="0.25">1/16</option><option value="0.5">1/8</option><option value="1">1/4</option><option value="0.125">1/32</option></select></label>' +
          '<label>VEL <input data-e="vel" type="range" min="0.1" max="1" step="0.01" value="' + this.vel + '"></label>') +
        '<button class="chip" data-e="len-" title="One bar shorter">LEN −</button><button class="chip" data-e="len+" title="One bar longer">LEN +</button>' +
        '<button class="chip" data-e="dbl" title="Repeat the clip\'s notes into a clip twice as long">DOUBLE</button>' +
        (drums ? '' : '<button class="chip" data-e="q" title="Snap every note to the grid">QUANTIZE</button><button class="chip" data-e="t-12">−12</button><button class="chip" data-e="t-1">−1</button><button class="chip" data-e="t+1">+1</button><button class="chip" data-e="t+12">+12</button>') +
        '<button class="chip" data-e="clear" title="Remove every note in this clip">CLEAR</button>' +
        '<button class="chip" data-e="zo-">−</button><button class="chip" data-e="zo+">+</button>' +
        '</div><div class="roll-scroll" data-ref="roll"></div>';
      const g = ed.querySelector('[data-e="grid"]');
      if (g) { g.value = String(this.grid); g.addEventListener('change', () => { this.grid = Number(g.value); U.store.set('studioGrid', this.grid); }); }
      const v = ed.querySelector('[data-e="vel"]');
      if (v) v.addEventListener('input', () => { this.vel = Number(v.value); });
      ed.querySelectorAll('button[data-e]').forEach((b) => b.addEventListener('click', () => this.editAct(b.dataset.e, t, clip)));
      this.buildRoll(ed.querySelector('[data-ref="roll"]'), t, clip);
    }

    editAct(a, t, clip) {
      const s = this.studio;
      const drums = t.type === 'drums';
      if (a === 'len-') {
        const len = Math.max(BAR, clip.len - BAR);
        if (len !== clip.len) { clip.len = len; s.emit('song'); }
      } else if (a === 'len+') {
        if (s.clipFree(t.id, clip.id, clip.start, clip.len + BAR)) { clip.len += BAR; s.emit('song'); } else U.toast('Something is in the way on this track');
      } else if (a === 'dbl') {
        if (!s.clipFree(t.id, clip.id, clip.start, clip.len * 2)) { U.toast('Something is in the way on this track'); return; }
        const copy = clip.notes.filter((n) => n.t < clip.len).map((n) => Object.assign({}, n, { t: n.t + clip.len }));
        clip.notes.push(...copy);
        clip.len *= 2;
        s.emit('song');
      } else if (a === 'clear') {
        clip.notes = [];
        this.selNote = null;
        s.emit('notes', { trackId: t.id, clipId: clip.id });
      } else if (a === 'q') {
        const g = this.grid;
        clip.notes.forEach((n) => { n.t = Math.max(0, Math.round(n.t / g) * g); n.d = Math.max(g, Math.round(n.d / g) * g); });
        s.emit('notes', { trackId: t.id, clipId: clip.id });
      } else if (a.startsWith('t') && !drums) {
        const d = Number(a.slice(1));
        clip.notes.forEach((n) => { n.n = clamp(n.n + d, 0, 127); });
        s.emit('notes', { trackId: t.id, clipId: clip.id });
      } else if (a === 'zo-' || a === 'zo+') {
        this.ppbE = clamp(this.ppbE * (a === 'zo+' ? 1.25 : 0.8), 12, 160);
        U.store.set('studioPpbE', this.ppbE);
        this.renderEditor();
      }
    }

    buildRoll(host, t, clip) {
      const s = this.studio;
      const drums = t.type === 'drums';
      const ppb = this.ppbE;
      const rowH = drums ? 17 : 12;
      const top = drums ? 15 : 96;
      const bot = drums ? 0 : 24;
      const rows = top - bot + 1;
      const W = clip.len * ppb;
      const H = rows * rowH;
      const PADS = DJ.DrumKit.PADS;
      this.rollEl = host;
      host.style.setProperty('--tc', t.color);

      let keys = '';
      let shade = '';
      for (let n = top; n >= bot; n--) {
        const y = (top - n) * rowH;
        if (drums) {
          keys += '<div class="rk drum" style="height:' + rowH + 'px">' + PADS[n].name + '</div>';
          shade += '<div class="rr' + (n % 2 ? ' alt' : '') + '" style="top:' + y + 'px;height:' + rowH + 'px"></div>';
        } else {
          const bl = isBlack(n);
          keys += '<div class="rk' + (bl ? ' blk' : '') + (n % 12 === 0 ? ' c' : '') + '" style="height:' + rowH + 'px">' + (n % 12 === 0 ? noteName(n) : '') + '</div>';
          shade += '<div class="rr' + (bl ? ' blk' : '') + (n % 12 === 0 ? ' c' : '') + '" style="top:' + y + 'px;height:' + rowH + 'px"></div>';
        }
      }
      const gridPx = (drums ? 0.25 : this.grid) * ppb;
      host.innerHTML = '<div class="roll-keys" style="height:' + H + 'px">' + keys + '</div>' +
        '<div class="roll-grid" style="width:' + W + 'px;height:' + H + 'px;background-size:' + BAR * ppb + 'px 100%,' + ppb + 'px 100%,' + gridPx + 'px 100%">' + shade + '<div class="roll-head"></div></div>';
      const grid = host.querySelector('.roll-grid');
      this.editHead = grid.querySelector('.roll-head');
      this.editHead.style.height = H + 'px';

      const noteEl = (n) => {
        const el = document.createElement('div');
        el.className = 'rn' + (n === this.selNote ? ' sel' : '');
        el._n = n;
        this.placeNote(el, n, drums, top, rowH, ppb);
        return el;
      };
      clip.notes.forEach((n) => { if (n.t < clip.len) grid.appendChild(noteEl(n)); });

      grid.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const el = e.target.closest('.rn');
        if (el) { clip.notes.splice(clip.notes.indexOf(el._n), 1); if (this.selNote === el._n) this.selNote = null; s.emit('notes', { trackId: t.id, clipId: clip.id }); }
      });
      grid.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const r = grid.getBoundingClientRect();
        const x = e.clientX - r.left;
        const y = e.clientY - r.top;
        const hit = e.target.closest('.rn');
        const gStep = drums ? 0.25 : this.grid;

        if (drums) {
          const pad = top - Math.floor(y / rowH);
          const step = Math.floor(x / ppb / 0.25) * 0.25;
          if (pad < 0 || pad > 15 || step >= clip.len) return;
          const at = clip.notes.findIndex((n) => n.n === pad && Math.abs(n.t - step) < 0.01);
          if (at >= 0) clip.notes.splice(at, 1);
          else { clip.notes.push({ t: step, n: pad, d: 0.25, v: e.shiftKey ? 1 : this.vel }); s.preview(t.id, pad, e.shiftKey ? 1 : 0.8); }
          s.emit('notes', { trackId: t.id, clipId: clip.id });
          return;
        }

        let note;
        let mode;
        if (hit) {
          note = hit._n;
          mode = e.clientX > hit.getBoundingClientRect().right - 6 ? 'resize' : 'move';
        } else {
          const tt = Math.floor(x / ppb / gStep) * gStep;
          const nn = top - Math.floor(y / rowH);
          if (nn < bot || nn > top || tt >= clip.len) return;
          note = { t: tt, n: nn, d: Math.min(this.lastLen || gStep, clip.len - tt), v: this.vel };
          clip.notes.push(note);
          const el = noteEl(note);
          grid.appendChild(el);
          mode = 'move';
          s.preview(t.id, nn, note.v);
        }
        this.selNote = note;
        grid.querySelectorAll('.rn').forEach((x2) => x2.classList.toggle('sel', x2._n === note));
        const el0 = Array.from(grid.querySelectorAll('.rn')).find((x2) => x2._n === note);
        const start = { t: note.t, n: note.n, d: note.d, x: e.clientX, y: e.clientY };
        let changed = !hit;
        this.editing = true;
        try { grid.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
        const move = (ev) => {
          const dx = (ev.clientX - start.x) / ppb;
          const dy = Math.round((ev.clientY - start.y) / rowH);
          if (mode === 'resize') {
            note.d = clamp(Math.round((start.d + dx) / gStep) * gStep, gStep, clip.len - note.t);
            this.lastLen = note.d;
          } else {
            const nt = clamp(Math.round((start.t + dx) / gStep) * gStep, 0, clip.len - gStep);
            const nnn = clamp(start.n - dy, bot, top);
            if (nnn !== note.n) s.preview(t.id, nnn, note.v);
            note.t = nt;
            note.n = nnn;
            if (note.t + note.d > clip.len) note.d = clip.len - note.t;
          }
          changed = true;
          if (el0) this.placeNote(el0, note, drums, top, rowH, ppb);
        };
        const up = (ev) => {
          grid.removeEventListener('pointermove', move);
          grid.removeEventListener('pointerup', up);
          grid.removeEventListener('pointercancel', up);
          try { grid.releasePointerCapture(ev.pointerId); } catch (err) { /* released */ }
          this.editing = false;
          if (changed) s.emit('notes', { trackId: t.id, clipId: clip.id });
        };
        grid.addEventListener('pointermove', move);
        grid.addEventListener('pointerup', up);
        grid.addEventListener('pointercancel', up);
      });

      // Keep the scroll position; on a fresh clip, centre on the notes (or middle C).
      const key = t.id + ':' + clip.id;
      if (key !== this.editKey) {
        this.editKey = key;
        let mid = 60;
        if (clip.notes.length && !drums) mid = clip.notes.reduce((a, n) => a + n.n, 0) / clip.notes.length;
        host.scrollTop = drums ? 0 : Math.max(0, (top - mid) * rowH - 70);
        host.scrollLeft = 0;
      } else {
        host.scrollTop = this.rollTop || 0;
        host.scrollLeft = this.rollLeft || 0;
      }
    }

    placeNote(el, n, drums, top, rowH, ppb) {
      el.style.left = n.t * ppb + 'px';
      el.style.top = (top - n.n) * rowH + 'px';
      el.style.width = Math.max(3, n.d * ppb - 1) + 'px';
      el.style.height = rowH - 1 + 'px';
      el.style.opacity = (0.55 + 0.45 * n.v).toFixed(2);
    }

    deleteSelNote() {
      const s = this.studio;
      const clip = s.clipOf(s.selTrack, s.selClip);
      if (!clip || !this.selNote) return;
      const i = clip.notes.indexOf(this.selNote);
      if (i >= 0) clip.notes.splice(i, 1);
      this.selNote = null;
      s.emit('notes', { trackId: s.selTrack, clipId: clip.id });
    }

    /* --------------------------------------------------------------- mixer */

    renderMixer() {
      const s = this.studio;
      const g = s.graph;
      const mix = this.ref.mix;
      mix.innerHTML = '';
      this.meters = [];
      this.mixCtl = {};
      const strips = U.h('<div class="mx-strips"></div>');
      s.song.tracks.forEach((t) => {
        const st = U.h(
          '<div class="mx-strip" style="--tc:' + t.color + '"><div class="mx-name" title="' + esc(t.name) + '">' + esc(t.name) + '</div>' +
          '<div class="mx-knobs"></div>' +
          '<div class="mx-fm"><div class="mx-fader"></div><canvas class="mx-meter"></canvas></div>' +
          '<div class="mx-btns"><button class="mini" data-m="mute">M</button><button class="mini" data-m="solo">S</button></div></div>'
        );
        const kn = st.querySelector('.mx-knobs');
        const knob = (key, label, min, max, val, def, bip, fmt) => {
          const cell = U.h('<div class="syn-cell"><span class="syn-cap">' + label + '</span></div>');
          const k = new DJ.Knob({ min, max, value: val, default: def, size: 28, bipolar: bip, format: fmt, onChange: (v) => s.setMixer(t.id, key, v) });
          cell.appendChild(k.el);
          kn.appendChild(cell);
          return k;
        };
        const pan = knob('pan', 'Pan', -1, 1, t.pan, 0, true, (v) => (Math.abs(v) < 0.04 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100)));
        const sr = knob('sendR', 'Rev', 0, 1, t.sendR, 0.12, false, (v) => Math.round(v * 100));
        const sd = knob('sendD', 'Dly', 0, 1, t.sendD, 0, false, (v) => Math.round(v * 100));
        const fader = new DJ.Fader({ min: 0, max: 1, value: t.vol, default: 0.8, onChange: (v) => s.setMixer(t.id, 'vol', v) });
        st.querySelector('.mx-fader').appendChild(fader.el);
        const cv = st.querySelector('.mx-meter');
        st.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => s.setMixer(t.id, b.dataset.m, !t[b.dataset.m])));
        st.addEventListener('pointerdown', () => { if (s.selTrack !== t.id) this.selectTrack(t.id); });
        strips.appendChild(st);
        this.mixCtl[t.id] = { st, pan, sr, sd, fader };
        if (g && g.strips[t.id]) this.meters.push(new DJ.Meter(cv, [g.strips[t.id].an]));
      });
      mix.appendChild(strips);

      const fx = U.h('<div class="mx-fx"></div>');
      const fxKnob = (host, label, min, max, val, def, fmt, fn) => {
        const cell = U.h('<div class="syn-cell"><span class="syn-cap">' + label + '</span></div>');
        const k = new DJ.Knob({ min, max, value: val, default: def, size: 34, format: fmt, onChange: fn });
        cell.appendChild(k.el);
        host.appendChild(cell);
        return k;
      };
      const pc = (v) => Math.round(v * 100) + '%';
      const rev = U.h('<div class="mx-card"><h4>REVERB</h4><div class="syn-row"></div></div>');
      fxKnob(rev.querySelector('.syn-row'), 'Size', 0, 1, s.song.fx.reverb.size, 0.45, pc, (v) => s.setFx('reverb', 'size', v));
      fxKnob(rev.querySelector('.syn-row'), 'Return', 0, 1.5, s.song.fx.reverb.level, 0.7, pc, (v) => s.setFx('reverb', 'level', v));
      const dly = U.h('<div class="mx-card"><h4>DELAY</h4><div class="syn-row"><div class="syn-cell sel"><span class="syn-cap">Time</span><select data-f="div"><option value="0.5">1/8</option><option value="0.75">dotted 1/8</option><option value="1">1/4</option><option value="1.5">dotted 1/4</option><option value="0.333">1/8 triplet</option></select></div></div></div>');
      const dsel = dly.querySelector('select');
      dsel.value = String(s.song.fx.delay.div);
      if (dsel.value !== String(s.song.fx.delay.div)) dsel.value = '0.75';
      dsel.addEventListener('change', () => s.setFx('delay', 'div', Number(dsel.value)));
      fxKnob(dly.querySelector('.syn-row'), 'Feedback', 0, 0.9, s.song.fx.delay.fb, 0.35, pc, (v) => s.setFx('delay', 'fb', v));
      fxKnob(dly.querySelector('.syn-row'), 'Return', 0, 1.5, s.song.fx.delay.level, 0.6, pc, (v) => s.setFx('delay', 'level', v));
      const mst = U.h('<div class="mx-card master"><h4>MASTER</h4><div class="mx-fm"><div class="mx-fader"></div><canvas class="mx-meter"></canvas></div></div>');
      const mf = new DJ.Fader({ min: 0, max: 1, value: s.song.master, default: 0.85, onChange: (v) => { s.song.master = v; s.applyMixer(s.graph, s.song); s.emit('mixer'); } });
      mst.querySelector('.mx-fader').appendChild(mf.el);
      if (g) this.meters.push(new DJ.Meter(mst.querySelector('canvas'), [g.masterAn]));
      fx.appendChild(rev);
      fx.appendChild(dly);
      fx.appendChild(mst);
      mix.appendChild(fx);
      this.syncMixer();
    }

    syncMixer() {
      const s = this.studio;
      if (!this.mixCtl) return;
      s.song.tracks.forEach((t) => {
        const c = this.mixCtl[t.id];
        if (!c) return;
        c.pan.set(t.pan, true);
        c.sr.set(t.sendR, true);
        c.sd.set(t.sendD, true);
        c.fader.set(t.vol, true);
        c.st.classList.toggle('sel', t.id === s.selTrack);
        c.st.querySelectorAll('button').forEach((b) => b.classList.toggle('on', !!t[b.dataset.m]));
      });
      this.ref.arr.querySelectorAll('.arr-head').forEach((h, i) => {
        const t = s.song.tracks[i - 1];
        if (!t) return;
        h.querySelectorAll('button[data-m="mute"]').forEach((b) => b.classList.toggle('on', t.mute));
        h.querySelectorAll('button[data-m="solo"]').forEach((b) => b.classList.toggle('on', t.solo));
      });
    }

    /* --------------------------------------------------------------- files */

    async exportWav() {
      const s = this.studio;
      U.toast('Rendering the song to WAV…');
      try {
        const r = await s.renderWav();
        this.download(r.blob, (s.song.name || 'song').replace(/[^\w\- ]+/g, '') + '.wav');
        U.toast('Exported ' + (r.seconds | 0) + ' s of audio' + (r.scale < 1 ? ' (levelled down to avoid clipping)' : ''), 'ok');
      } catch (err) {
        U.toast('Export failed: ' + (err && err.message));
        U.report('studio export: ' + (err && err.stack));
      }
    }

    async bounce(pad) {
      const s = this.studio;
      U.toast('Rendering the loop…');
      try {
        const r = await s.bounce(this.ref.bsrc.value);
        if (pad >= 0) {
          DJ.padFromBuffer(this.app, pad, r.name, r.buffer);
        } else {
          this.download(DJ.bufferWav(r.buffer), r.name.replace(/[^\w\- ]+/g, '') + '.wav');
          U.toast('Saved ' + r.seconds.toFixed(1) + ' s as WAV', 'ok');
        }
      } catch (err) {
        U.toast((err && err.message) || 'Bounce failed', 'bad');
      }
    }

    exportJson() {
      const s = this.studio;
      this.download(new Blob([JSON.stringify(s.song)], { type: 'application/json' }), (s.song.name || 'song').replace(/[^\w\- ]+/g, '') + '.tdjsong.json');
    }

    download(blob, name) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 15000);
    }

    importFile() {
      const f = this.ref.file.files[0];
      this.ref.file.value = '';
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        try {
          const song = JSON.parse(String(rd.result));
          if (!song || !Array.isArray(song.tracks) || !song.tracks.length) throw new Error('not a song file');
          this.studio.loadSong(song);
          U.toast('Opened ' + (song.name || f.name), 'ok');
        } catch (err) {
          U.toast('That file is not a Take DJ Over song');
        }
      };
      rd.readAsText(f);
    }
  }

  DJ.StudioUI = StudioUI;
})();
