/* TDJ Studio: the song model, its audio graph and the transport.
 *
 * A song is tracks of clips of notes, in beats (4 beats to a bar). Synth tracks
 * hold pitched notes; drum tracks hold pad numbers. The same scheduling code
 * plays the song live (a short look-ahead timer on the app's AudioContext) and
 * renders it to a WAV (an OfflineAudioContext), so what you hear is what you export.
 * Output goes into the DJ master bus, so the studio rides the same fader, limiter
 * and REC as the decks. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;
  const S = DJ.SynthEngine;
  const K = DJ.DrumKit;

  const BAR = 4; // beats per bar
  const COLORS = ['#23d5ee', '#f45fb0', '#ffb347', '#7dd87d', '#b58cff', '#ff6b6b', '#5ab0ff', '#e6e66a'];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  let seq = 0;
  const uid = (p) => p + Date.now().toString(36) + (++seq).toString(36) + Math.floor(Math.random() * 1296).toString(36);

  /* ----------------------------------------------------------------- songs */

  function newTrack(type, index, name) {
    const t = {
      id: uid('t'),
      name: name || (type === 'drums' ? 'Drums' : type === 'audio' ? 'Audio ' + (index + 1) : 'Synth ' + (index + 1)),
      type,
      color: COLORS[index % COLORS.length],
      vol: 0.8,
      pan: 0,
      mute: false,
      solo: false,
      sendR: 0.12,
      sendD: 0,
      hp: 20, // low cut, Hz (20 = off)
      lp: 20000, // high cut, Hz (20000 = off)
      clips: [],
    };
    if (type === 'drums') t.pads = DJ.DrumKit.PADS.map(() => ({ tune: 0, decay: 1, level: 1 }));
    else if (type === 'synth') t.patch = Object.assign({}, S.initPatch());
    return t;
  }

  function newClip(start, len) {
    return { id: uid('c'), start, len, notes: [] };
  }

  function emptySong() {
    return {
      name: 'Untitled',
      bpm: 120,
      master: 0.85,
      loop: { on: true, start: 0, end: 16 },
      fx: { reverb: { size: 0.45, level: 0.7 }, delay: { div: 0.75, fb: 0.35, level: 0.6 } },
      tracks: [newTrack('drums', 0), newTrack('synth', 1)],
    };
  }

  // A small afro-house sketch in A minor so the studio makes sound the first time it opens.
  function demoSong() {
    const song = emptySong();
    song.name = 'Midnight sketch';
    song.bpm = 122;
    song.loop = { on: true, start: 0, end: 32 };
    const drums = song.tracks[0];
    const bass = newTrack('synth', 1, 'Bass');
    const pad = newTrack('synth', 2, 'Pad');
    const lead = newTrack('synth', 3, 'Pluck');
    song.tracks = [drums, bass, pad, lead];

    // Drums: pads are kick 0, snare 1, clap 2, rim 3, hat closed 4, hat open 5, shaker 6, cowbell 7, conga hi 11, conga lo 12
    const dc = newClip(0, 32);
    for (let b = 0; b < 8; b++) {
      const o = b * BAR;
      for (let i = 0; i < 4; i++) dc.notes.push({ t: o + i, n: 0, d: 0.25, v: 0.95 });
      dc.notes.push({ t: o + 1, n: 2, d: 0.25, v: 0.85 }, { t: o + 3, n: 2, d: 0.25, v: 0.85 });
      for (let i = 0; i < 4; i++) dc.notes.push({ t: o + i + 0.5, n: 5, d: 0.25, v: 0.6 });
      for (let i = 0; i < 8; i++) dc.notes.push({ t: o + i * 0.5 + 0.25, n: 4, d: 0.25, v: i % 2 ? 0.4 : 0.55 });
      dc.notes.push({ t: o + 0.75, n: 11, d: 0.25, v: 0.7 }, { t: o + 1.75, n: 12, d: 0.25, v: 0.65 }, { t: o + 2.75, n: 11, d: 0.25, v: 0.7 }, { t: o + 3.5, n: 12, d: 0.25, v: 0.6 });
    }
    drums.clips.push(dc);

    const roots = [45, 41, 43, 45];
    bass.patch = Object.assign(S.initPatch(), S.FACTORY['Afro Bass']);
    const bc = newClip(8, 24);
    for (let b = 0; b < 6; b++) {
      const r = roots[b % 4];
      const o = b * BAR;
      [[0, 0, 0.5], [0.75, 0, 0.25], [1.5, 7, 0.5], [2.5, 0, 0.5], [3.25, 12, 0.25]].forEach((e) => bc.notes.push({ t: o + e[0], n: r + e[1], d: e[2], v: 0.9 }));
    }
    bass.clips.push(bc);

    const chords = [[57, 60, 64], [53, 57, 60], [55, 59, 62], [57, 60, 64]];
    pad.patch = Object.assign(S.initPatch(), S.FACTORY['Warm Pad']);
    pad.sendR = 0.3;
    const pc = newClip(0, 32);
    for (let b = 0; b < 8; b++) chords[b % 4].forEach((n) => pc.notes.push({ t: b * BAR, n, d: 3.8, v: 0.7 }));
    pad.clips.push(pc);

    lead.patch = Object.assign(S.initPatch(), S.FACTORY['Marimba Pluck']);
    lead.sendR = 0.25;
    lead.sendD = 0.3;
    const lc = newClip(16, 16);
    for (let b = 0; b < 4; b++) {
      const c = chords[b % 4];
      [0, 1, 2, 1, 0, 1, 2, 1].forEach((idx, i) => lc.notes.push({ t: b * BAR + i * 0.5, n: c[idx] + 12, d: 0.4, v: i % 2 ? 0.6 : 0.8 }));
    }
    lead.clips.push(lc);
    return song;
  }

  /* ---------------------------------------------------------------- helpers */

  function makeImpulse(ctx, size) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * (0.4 + clamp(size, 0, 1) * 3.2));
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let seed = 9001 + ch * 77;
      let lp = 0;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const n = (seed / 4294967296) * 2 - 1;
        lp += (n - lp) * (0.55 - 0.4 * (i / len)); // darker as it decays
        d[i] = lp * Math.pow(1 - i / len, 2.6);
      }
    }
    return buf;
  }

  // PCM WAV (16 or 24 bit) from planar float channels.
  function encodePcm(chs, sr, bits) {
    const ch = chs.length;
    const n = chs[0].length;
    const bps = bits / 8;
    const out = new DataView(new ArrayBuffer(44 + n * ch * bps));
    const str = (o, t) => { for (let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * bps, true); str(8, 'WAVE'); str(12, 'fmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
    out.setUint32(24, sr, true); out.setUint32(28, sr * ch * bps, true);
    out.setUint16(32, ch * bps, true); out.setUint16(34, bits, true); str(36, 'data'); out.setUint32(40, n * ch * bps, true);
    let o = 44;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < ch; c++) {
        const v = clamp(chs[c][i], -1, 1);
        if (bits === 24) {
          const x = Math.round(v < 0 ? v * 0x800000 : v * 0x7fffff);
          out.setUint8(o, x & 255); out.setUint8(o + 1, (x >> 8) & 255); out.setUint8(o + 2, (x >> 16) & 255);
          o += 3;
        } else {
          out.setInt16(o, Math.round(v < 0 ? v * 0x8000 : v * 0x7fff), true);
          o += 2;
        }
      }
    }
    return new Blob([out.buffer], { type: 'audio/wav' });
  }

  /* ----------------------------------------------------------------- studio */

  class Studio {
    constructor(app) {
      this.app = app;
      const saved = U.store.get('studioSong', null);
      this.song = saved && saved.tracks && saved.tracks.length ? this.fix(saved) : demoSong();
      this.graph = null;
      this.playing = false;
      this.recording = false;
      this.quantize = U.store.get('studioQuant', true);
      this.click = U.store.get('studioClick', false);
      this.pos = 0;
      this.timer = 0;
      this.anchors = [];
      this.recHeld = {};
      this.listeners = [];
      this.saveTimer = 0;
      this.selTrack = this.song.tracks[0].id;
      this.selClip = null;
      this.bank = {}; // decoded audio files, by id (see studioaudio.js)
      this.xfCache = new Map();
      this.fresh = false;
      setTimeout(() => { if (this.restoreAudio) this.restoreAudio(); }, 0);
    }

    fix(s) {
      // Songs saved by an older build get any missing fields filled in.
      const base = emptySong();
      s.name = s.name || 'Untitled';
      s.bpm = clamp(Number(s.bpm) || 120, 40, 220);
      s.master = s.master != null ? s.master : 0.85;
      s.loop = Object.assign(base.loop, s.loop || {});
      s.fx = { reverb: Object.assign(base.fx.reverb, (s.fx && s.fx.reverb) || {}), delay: Object.assign(base.fx.delay, (s.fx && s.fx.delay) || {}) };
      s.tracks.forEach((t, i) => {
        t.type = t.type === 'drums' ? 'drums' : t.type === 'audio' ? 'audio' : 'synth';
        const d = newTrack(t.type, i);
        Object.keys(d).forEach((k) => { if (t[k] == null) t[k] = d[k]; });
        t.clips.forEach((c) => {
          c.notes = c.notes || [];
          c.id = c.id || uid('c');
          if (c.audio) c.audio = Object.assign({ off: 0, gain: 0, fi: 0, fo: 0, loop: false, xf: 0 }, c.audio);
        });
      });
      return s;
    }

    on(fn) { this.listeners.push(fn); }
    emit(what, data) {
      this.listeners.forEach((fn) => { try { fn(what, data); } catch (e) { U.report('studio listener: ' + (e && e.message)); } });
      if (what === 'song' || what === 'notes' || what === 'mixer' || what === 'patch' || what === 'audioclip') this.queueSave();
    }
    queueSave() {
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => U.store.set('studioSong', this.song), 400);
    }

    track(id) { return this.song.tracks.find((t) => t.id === id) || null; }
    clipOf(trackId, clipId) {
      const t = this.track(trackId);
      return t ? t.clips.find((c) => c.id === clipId) || null : null;
    }
    get spb() { return 60 / this.song.bpm; }

    songEndBeat() {
      let end = 0;
      this.song.tracks.forEach((t) => t.clips.forEach((c) => { end = Math.max(end, c.start + c.len); }));
      return Math.max(BAR, Math.ceil(end / BAR) * BAR);
    }

    /* ----------------------------------------------------------- the graph */

    buildGraph(ctx, dest, song, live) {
      const g = { ctx, strips: {}, live: !!live };
      g.master = ctx.createGain();
      g.master.gain.value = Math.pow(song.master, 2);
      g.masterAn = ctx.createAnalyser();
      g.masterAn.fftSize = 1024;
      g.master.connect(g.masterAn);
      g.master.connect(dest);

      g.revIn = ctx.createGain();
      g.rev = ctx.createConvolver();
      g.rev.buffer = makeImpulse(ctx, song.fx.reverb.size);
      g.revOut = ctx.createGain();
      g.revIn.connect(g.rev);
      g.rev.connect(g.revOut);
      g.revOut.connect(g.master);

      g.dlyIn = ctx.createGain();
      g.dly = ctx.createDelay(4);
      g.dlyLp = ctx.createBiquadFilter();
      g.dlyLp.type = 'lowpass';
      g.dlyLp.frequency.value = 3200;
      g.dlyFb = ctx.createGain();
      g.dlyOut = ctx.createGain();
      g.dlyIn.connect(g.dly);
      g.dly.connect(g.dlyLp);
      g.dlyLp.connect(g.dlyOut);
      g.dlyLp.connect(g.dlyFb);
      g.dlyFb.connect(g.dly);
      g.dlyOut.connect(g.master);

      g.clickOut = ctx.createGain();
      g.clickOut.gain.value = 0.25;
      g.clickOut.connect(dest);

      song.tracks.forEach((t) => this.addStrip(g, t));
      this.applyFx(g, song);
      this.applyMixer(g, song);
      return g;
    }

    addStrip(g, t) {
      const ctx = g.ctx;
      const st = {};
      st.in = ctx.createGain();
      st.hp = ctx.createBiquadFilter();
      st.hp.type = 'highpass';
      st.hp.frequency.value = 5;
      st.lp = ctx.createBiquadFilter();
      st.lp.type = 'lowpass';
      st.lp.frequency.value = Math.min(20000, ctx.sampleRate / 2 - 50);
      st.pan = ctx.createStereoPanner();
      st.fader = ctx.createGain();
      st.mute = ctx.createGain();
      st.an = ctx.createAnalyser();
      st.an.fftSize = 512;
      st.sendR = ctx.createGain();
      st.sendD = ctx.createGain();
      st.in.connect(st.hp);
      st.hp.connect(st.lp);
      st.lp.connect(st.pan);
      st.pan.connect(st.fader);
      st.fader.connect(st.mute);
      st.mute.connect(g.master);
      st.mute.connect(st.an);
      st.mute.connect(st.sendR);
      st.mute.connect(st.sendD);
      st.sendR.connect(g.revIn);
      st.sendD.connect(g.dlyIn);
      if (t.type === 'drums') {
        st.inst = new K(ctx, st.in);
        st.inst.setPads(t.pads);
      } else if (t.type === 'audio') {
        st.inst = new Studio.AudioInst(ctx);
      } else {
        st.inst = new S(ctx, st.in);
        st.inst.setAll(t.patch);
      }
      g.strips[t.id] = st;
      return st;
    }

    removeStrip(g, id) {
      const st = g.strips[id];
      if (!st) return;
      try { if (st.inst.destroy) st.inst.destroy(); st.in.disconnect(); st.mute.disconnect(); } catch (e) { /* gone */ }
      delete g.strips[id];
    }

    applyMixer(g, song) {
      if (!g) return;
      const t0 = g.ctx.currentTime;
      const anySolo = song.tracks.some((t) => t.solo);
      g.master.gain.setTargetAtTime(Math.pow(song.master, 2), t0, 0.02);
      song.tracks.forEach((t) => {
        const st = g.strips[t.id];
        if (!st) return;
        st.fader.gain.setTargetAtTime(Math.pow(t.vol, 2) * 1.15, t0, 0.015);
        st.pan.pan.setTargetAtTime(clamp(t.pan, -1, 1), t0, 0.015);
        st.hp.frequency.setTargetAtTime(t.hp > 20 ? clamp(t.hp, 20, 4000) : 5, t0, 0.02);
        st.lp.frequency.setTargetAtTime(clamp(t.lp, 200, g.ctx.sampleRate / 2 - 50), t0, 0.02);
        const audible = !t.mute && (!anySolo || t.solo);
        st.mute.gain.setTargetAtTime(audible ? 1 : 0, t0, 0.01);
        st.sendR.gain.setTargetAtTime(t.sendR, t0, 0.02);
        st.sendD.gain.setTargetAtTime(t.sendD, t0, 0.02);
      });
    }

    applyFx(g, song) {
      if (!g) return;
      const t0 = g.ctx.currentTime;
      const fx = song.fx;
      g.revOut.gain.setTargetAtTime(fx.reverb.level, t0, 0.02);
      g.dly.delayTime.setTargetAtTime(clamp(fx.delay.div * (60 / song.bpm), 0.02, 3.9), t0, 0.02);
      g.dlyFb.gain.setTargetAtTime(clamp(fx.delay.fb, 0, 0.92), t0, 0.02);
      g.dlyOut.gain.setTargetAtTime(fx.delay.level, t0, 0.02);
    }

    ensure() {
      if (this.graph) return this.graph;
      const e = this.app.engine;
      if (!e || !e.ctx || !e.masterIn) return null;
      this.graph = this.buildGraph(e.ctx, e.masterIn, this.song, true);
      this.reverbSize = this.song.fx.reverb.size;
      return this.graph;
    }

    syncStrips() {
      const g = this.graph;
      if (!g) return;
      this.song.tracks.forEach((t) => { if (!g.strips[t.id]) this.addStrip(g, t); });
      Object.keys(g.strips).forEach((id) => { if (!this.track(id)) this.removeStrip(g, id); });
      this.applyMixer(g, this.song);
    }

    setReverbSize(v) {
      this.song.fx.reverb.size = v;
      clearTimeout(this.revTimer);
      this.revTimer = setTimeout(() => {
        if (this.graph) this.graph.rev.buffer = makeImpulse(this.graph.ctx, this.song.fx.reverb.size);
      }, 180);
      this.emit('mixer');
    }

    /* ----------------------------------------------------------- scheduling */

    // Place every note whose absolute beat falls in [a, b) on the clock. mapTime
    // turns a beat into seconds on the graph's context.
    scheduleRange(g, song, a, b, mapTime, fresh, limitEnd) {
      const spb = 60 / song.bpm;
      if (this.scheduleAudio) this.scheduleAudio(g, song, a, b, mapTime, fresh, limitEnd);
      song.tracks.forEach((t) => {
        if (t.type === 'audio') return;
        const st = g.strips[t.id];
        if (!st) return;
        t.clips.forEach((c) => {
          if (c.start >= b || c.start + c.len <= a) return;
          c.notes.forEach((n) => {
            if (n.t >= c.len) return;
            const abs = c.start + n.t;
            if (abs < a || abs >= b) return;
            const when = mapTime(abs);
            if (t.type === 'drums') st.inst.hit(n.n, n.v, when);
            else st.inst.schedule(n.n, n.v, when, Math.min(n.d, c.len - n.t) * spb);
          });
        });
      });
    }

    /* ------------------------------------------------------------ transport */

    play() {
      if (this.playing) return;
      const g = this.ensure();
      if (!g) { U.toast('Audio is not ready yet - click anywhere in the app first'); return; }
      this.app.engine.resume();
      const L = this.song.loop;
      if (L.on && (this.pos >= L.end || this.pos < 0)) this.pos = L.start;
      this.playing = true;
      this.fresh = true;
      this.cursor = this.pos;
      this.cursorTime = g.ctx.currentTime + 0.08;
      this.lastSpb = this.spb;
      this.anchors = [{ time: this.cursorTime, beat: this.cursor, spb: this.lastSpb }];
      this.timer = setInterval(() => this.tick(), 25);
      this.tick();
      this.emit('transport');
    }

    tick() {
      const g = this.graph;
      if (!g || !this.playing) return;
      const L = this.song.loop;
      const ahead = g.ctx.currentTime + 0.2;
      let guard = 0;
      while (this.cursorTime < ahead && guard++ < 80) {
        const spb = this.spb;
        if (spb !== this.lastSpb) {
          this.lastSpb = spb;
          this.anchors.push({ time: this.cursorTime, beat: this.cursor, spb });
        }
        let end = this.cursor + 0.25;
        if (L.on && this.cursor < L.end) end = Math.min(end, L.end);
        const t0 = this.cursorTime;
        const b0 = this.cursor;
        const fresh = this.fresh;
        this.fresh = false;
        this.scheduleRange(g, this.song, b0, end, (beat) => t0 + (beat - b0) * spb, fresh, L.on && b0 < L.end ? L.end : null);
        if (this.click) {
          for (let k = Math.ceil(b0 - 1e-9); k < end - 1e-9; k++) this.clickAt(g, t0 + (k - b0) * spb, k % BAR === 0);
        }
        this.cursorTime = t0 + (end - b0) * spb;
        this.cursor = end;
        if (L.on && this.cursor >= L.end - 1e-9) {
          this.cursor = L.start;
          this.fresh = true;
          this.anchors.push({ time: this.cursorTime, beat: this.cursor, spb });
        }
      }
      // Anchors older than the one in force are not needed.
      const now = g.ctx.currentTime;
      while (this.anchors.length > 2 && this.anchors[1].time <= now) this.anchors.shift();
    }

    clickAt(g, when, accent) {
      const o = g.ctx.createOscillator();
      const e = g.ctx.createGain();
      o.frequency.value = accent ? 1760 : 1175;
      e.gain.setValueAtTime(0.0001, when);
      e.gain.linearRampToValueAtTime(accent ? 1 : 0.6, when + 0.002);
      e.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
      o.connect(e).connect(g.clickOut);
      o.start(when);
      o.stop(when + 0.07);
    }

    currentBeat() {
      if (!this.playing || !this.graph || !this.anchors.length) return this.pos;
      const now = this.graph.ctx.currentTime;
      let a = this.anchors[0];
      for (const x of this.anchors) if (x.time <= now) a = x;
      if (now < a.time) return a.beat;
      return a.beat + (now - a.time) / a.spb;
    }

    stop() {
      if (!this.playing) {
        this.pos = 0;
        this.emit('transport');
        return;
      }
      this.pos = this.currentBeat();
      this.playing = false;
      clearInterval(this.timer);
      this.flushRecording();
      this.silence();
      this.emit('transport');
    }

    toggle() { if (this.playing) this.stop(); else this.play(); }

    rewind() {
      const was = this.playing;
      if (was) { this.playing = false; clearInterval(this.timer); this.silence(); }
      this.pos = 0;
      if (was) this.play(); else this.emit('transport');
    }

    seek(beat) {
      beat = Math.max(0, beat);
      if (this.playing) {
        this.playing = false;
        clearInterval(this.timer);
        this.silence();
        this.pos = beat;
        this.play();
      } else {
        this.pos = beat;
        this.emit('transport');
      }
    }

    silence() {
      const g = this.graph;
      if (!g) return;
      Object.keys(g.strips).forEach((id) => { const i = g.strips[id].inst; if (i.allOff) i.allOff(); });
    }

    setBpm(v) {
      this.song.bpm = clamp(Math.round(Number(v) * 10) / 10 || 120, 40, 220);
      this.applyFx(this.graph, this.song);
      this.emit('song');
    }

    /* ------------------------------------------------------------ recording */

    snap(beat) { return this.quantize ? Math.round(beat / 0.25) * 0.25 : beat; }

    recNoteOn(trackId, note, vel) {
      if (!this.playing || !this.recording) return;
      this.recHeld[trackId + ':' + note] = { trackId, note, beat: this.currentBeat(), vel };
    }

    recNoteOff(trackId, note) {
      const key = trackId + ':' + note;
      const h = this.recHeld[key];
      if (!h) return;
      delete this.recHeld[key];
      const t = this.track(trackId);
      let d = this.currentBeat() - h.beat;
      if (d <= 0) d = 0.25; // the loop wrapped under a held note
      if (t && t.type === 'drums') d = 0.25;
      this.addNote(trackId, this.snap(h.beat), note, Math.max(0.0625, this.quantize ? Math.max(0.25, Math.round(d / 0.25) * 0.25) : d), h.vel);
    }

    flushRecording() {
      Object.keys(this.recHeld).forEach((k) => {
        const h = this.recHeld[k];
        this.recNoteOff(h.trackId, h.note);
      });
    }

    // Put a note into the clip that covers its start, making a clip when none does.
    addNote(trackId, start, note, dur, vel) {
      const t = this.track(trackId);
      if (!t) return null;
      let clip = t.clips.find((c) => c.start <= start + 1e-9 && start < c.start + c.len);
      if (!clip) {
        const cs = Math.floor(start / 16) * 16;
        let len = 16;
        t.clips.forEach((c) => { if (c.start > cs && c.start < cs + len) len = c.start - cs; });
        if (len < BAR) len = BAR;
        clip = newClip(cs, len);
        t.clips.push(clip);
      }
      const n = { t: Math.max(0, start - clip.start), n: note, d: dur, v: vel == null ? 0.8 : vel };
      clip.notes.push(n);
      this.emit('notes', { trackId, clipId: clip.id });
      return { clip, note: n };
    }

    /* ------------------------------------------------------------- editing */

    addTrack(type, name) {
      const t = newTrack(type, this.song.tracks.length, name);
      if (type === 'drums') t.name = 'Drums ' + (this.song.tracks.filter((x) => x.type === 'drums').length + 1);
      this.song.tracks.push(t);
      this.syncStrips();
      this.selTrack = t.id;
      this.emit('song');
      return t;
    }

    removeTrack(id) {
      if (this.song.tracks.length <= 1) { U.toast('A song needs at least one track'); return; }
      this.song.tracks = this.song.tracks.filter((t) => t.id !== id);
      if (this.selTrack === id) this.selTrack = this.song.tracks[0].id;
      this.selClip = null;
      this.syncStrips();
      this.emit('song');
    }

    addClip(trackId, start, len) {
      const t = this.track(trackId);
      if (!t) return null;
      const c = newClip(start, len || BAR * 2);
      // Never overlap a neighbour on the same track: trim the new clip to fit.
      t.clips.forEach((o) => { if (o.start >= c.start && o.start < c.start + c.len) c.len = Math.max(1, o.start - c.start); });
      if (t.clips.some((o) => o.start <= c.start && c.start < o.start + o.len)) return null;
      t.clips.push(c);
      this.selTrack = trackId;
      this.selClip = c.id;
      this.emit('song');
      return c;
    }

    removeClip(trackId, clipId) {
      const t = this.track(trackId);
      if (!t) return;
      t.clips = t.clips.filter((c) => c.id !== clipId);
      if (this.selClip === clipId) this.selClip = null;
      this.emit('song');
    }

    duplicateClip(trackId, clipId) {
      const t = this.track(trackId);
      const c = this.clipOf(trackId, clipId);
      if (!t || !c) return null;
      let start = c.start + c.len;
      while (t.clips.some((o) => start < o.start + o.len && o.start < start + c.len)) start += BAR;
      const copy = { id: uid('c'), start, len: c.len, notes: c.notes.map((n) => Object.assign({}, n)) };
      if (c.audio) copy.audio = Object.assign({}, c.audio);
      t.clips.push(copy);
      this.selClip = copy.id;
      this.emit('song');
      return copy;
    }

    // Does [start, start+len) collide with another clip on the track?
    clipFree(trackId, clipId, start, len) {
      const t = this.track(trackId);
      return !t.clips.some((o) => o.id !== clipId && start < o.start + o.len - 1e-9 && o.start < start + len - 1e-9);
    }

    setMixer(id, key, value) {
      const t = this.track(id);
      if (!t) return;
      t[key] = value;
      this.applyMixer(this.graph, this.song);
      this.emit('mixer', { id, key });
    }

    setPatch(id, key, value) {
      const t = this.track(id);
      if (!t || t.type !== 'synth') return;
      t.patch[key] = value;
      const st = this.graph && this.graph.strips[id];
      if (st) st.inst.set(key, value);
      this.emit('patch');
    }

    replacePatch(id, patch) {
      const t = this.track(id);
      if (!t || t.type !== 'synth') return;
      t.patch = Object.assign(S.initPatch(), patch);
      const st = this.graph && this.graph.strips[id];
      if (st) st.inst.setAll(t.patch);
      this.emit('patch');
    }

    setPad(id, index, key, value) {
      const t = this.track(id);
      if (!t || t.type !== 'drums') return;
      t.pads[index][key] = value;
      const st = this.graph && this.graph.strips[id];
      if (st) st.inst.setPads(t.pads);
      this.emit('patch');
    }

    setFx(group, key, value) {
      this.song.fx[group][key] = value;
      if (group === 'reverb' && key === 'size') { this.setReverbSize(value); return; }
      this.applyFx(this.graph, this.song);
      this.emit('mixer');
    }

    /* ------------------------------------------------------------- listening */

    // Play a note for the user right now (clicking the piano roll, a pad, a key).
    preview(trackId, note, vel, hold) {
      const g = this.ensure();
      const t = this.track(trackId);
      if (!g || !t) return;
      this.app.engine.resume();
      const st = g.strips[trackId];
      if (t.type === 'audio') return;
      if (t.type === 'drums') st.inst.hit(note, vel == null ? 0.8 : vel);
      else {
        st.inst.noteOn(note, vel == null ? 0.8 : vel);
        setTimeout(() => st.inst.noteOff(note), hold || 260);
      }
    }

    levels() {
      const g = this.graph;
      if (!g) return null;
      const buf = this._lv || (this._lv = new Float32Array(2048));
      const peak = (an) => {
        an.getFloatTimeDomainData(buf);
        let m = 0;
        for (let i = 0; i < an.fftSize; i++) { const v = Math.abs(buf[i]); if (v > m) m = v; }
        return m;
      };
      const out = { master: peak(g.masterAn) };
      Object.keys(g.strips).forEach((id) => { out[id] = peak(g.strips[id].an); });
      return out;
    }

    /* ---------------------------------------------------------- songs & files */

    newSong() {
      this.stop();
      this.song = emptySong();
      this.afterLoad();
    }

    loadDemo() {
      this.stop();
      this.song = demoSong();
      this.afterLoad();
    }

    loadSong(song) {
      this.stop();
      this.song = this.fix(song);
      this.afterLoad();
    }

    afterLoad() {
      this.pos = 0;
      this.selTrack = this.song.tracks[0].id;
      this.selClip = null;
      if (this.graph) {
        Object.keys(this.graph.strips).slice().forEach((id) => this.removeStrip(this.graph, id));
        this.song.tracks.forEach((t) => this.addStrip(this.graph, t));
        this.graph.rev.buffer = makeImpulse(this.graph.ctx, this.song.fx.reverb.size);
        this.applyFx(this.graph, this.song);
        this.applyMixer(this.graph, this.song);
      }
      this.emit('song');
      this.emit('loaded');
      if (this.restoreAudio) this.restoreAudio();
    }

    saveNamed() {
      const all = U.store.get('studioSongs', {});
      all[this.song.name] = JSON.parse(JSON.stringify(this.song));
      U.store.set('studioSongs', all);
      return Object.keys(all);
    }

    savedNames() { return Object.keys(U.store.get('studioSongs', {})); }

    openNamed(name) {
      const all = U.store.get('studioSongs', {});
      if (all[name]) this.loadSong(JSON.parse(JSON.stringify(all[name])));
    }

    deleteNamed(name) {
      const all = U.store.get('studioSongs', {});
      delete all[name];
      U.store.set('studioSongs', all);
    }

    // Render the song (or its loop range) to a WAV. opts: { range: 'song'|'loop', mono, sr,
    // bits: 16|24, norm: peak dBFS or null, tail: seconds of ring-out, fold: wrap the ring-out
    // onto the start so the file loops without a gap }.
    async renderWav(opts) {
      const o = Object.assign({ range: 'song', mono: false, sr: 44100, bits: 16, norm: null, tail: 3.5, fold: false }, opts || {});
      const song = this.song;
      const spb = 60 / song.bpm;
      let a = 0;
      let b = this.songEndBeat();
      if (o.range === 'loop' && song.loop && song.loop.end > song.loop.start) { a = song.loop.start; b = song.loop.end; }
      const sr = o.sr;
      const lead = 0.05;
      const len = (b - a) * spb;
      const tail = o.fold ? Math.max(1, o.tail) : Math.max(0, o.tail);
      const oc = new OfflineAudioContext(2, Math.ceil((len + lead + tail) * sr), sr);
      const g = this.buildGraph(oc, oc.destination, song, false);
      this.scheduleRange(g, song, a, b, (beat) => lead + (beat - a) * spb, true, null);
      const raw = await oc.startRendering();
      const start = Math.round(lead * sr);
      const n = o.fold ? Math.round(len * sr) : raw.length - start;
      let chs = [];
      for (let c = 0; c < 2; c++) {
        const src = raw.getChannelData(c);
        const dst = new Float32Array(n);
        for (let i = 0; i < n; i++) dst[i] = src[start + i] || 0;
        if (o.fold) for (let i = start + n; i < src.length; i++) dst[(i - start - n) % n] += src[i];
        chs.push(dst);
      }
      if (o.mono) {
        const m = new Float32Array(n);
        for (let i = 0; i < n; i++) m[i] = (chs[0][i] + chs[1][i]) * 0.5;
        chs = [m];
      }
      let peak = 0;
      chs.forEach((d) => { for (let i = 0; i < n; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; } });
      let scale = 1;
      if (o.norm != null) scale = peak > 1e-6 ? Math.pow(10, o.norm / 20) / peak : 1;
      else if (peak > 0.97) scale = 0.97 / peak;
      if (scale !== 1) chs.forEach((d) => { for (let i = 0; i < n; i++) d[i] *= scale; });
      return { blob: encodePcm(chs, sr, o.bits), peak, scale, seconds: n / sr, frames: n, channels: chs, sr };
    }
  }

  // Render the selected clip, or the loop range of every track, to a seamless audio loop.
  Studio.prototype.bounce = async function (what) {
    const song = JSON.parse(JSON.stringify(this.song));
    const spb = 60 / song.bpm;
    let a, b, name;
    if (what === 'clip') {
      const t = song.tracks.find((x) => x.id === this.selTrack);
      const c = t && t.clips.find((x) => x.id === this.selClip);
      if (!t || !c) throw new Error('Select a clip first');
      t.mute = false;
      t.solo = false;
      t.clips = [c];
      song.tracks = [t];
      a = c.start;
      b = c.start + c.len;
      name = (t.name + ' clip').slice(0, 24);
    } else {
      const L = song.loop;
      a = L && L.end > L.start ? L.start : 0;
      b = L && L.end > L.start ? L.end : this.songEndBeat();
      name = (song.name + ' loop').slice(0, 24);
    }
    const sr = 44100;
    const lead = 0.05;
    const len = (b - a) * spb;
    const oc = new OfflineAudioContext(2, Math.ceil((len + lead + 3) * sr), sr);
    const g = this.buildGraph(oc, oc.destination, song, false);
    this.scheduleRange(g, song, a, b, (beat) => lead + (beat - a) * spb, true, null);
    const raw = await oc.startRendering();
    const buffer = DJ.foldLoop(this.app.engine.ctx, raw, Math.round(lead * sr), len);
    return { buffer, name, seconds: len };
  };

  Studio.BAR = BAR;
  Studio.COLORS = COLORS;
  Studio.demoSong = demoSong;
  Studio.emptySong = emptySong;
  DJ.Studio = Studio;
})();
