/* TDJ Studio audio tracks: import sound files, place them as clips, loop them
 * seamlessly, and keep them between sessions.
 *
 * The audio bank holds the decoded files (and a 16-bit copy in the browser's
 * IndexedDB so a song still has its sounds after a reload). A clip on an audio
 * track points at a bank item and carries its own trim, gain, fades and loop. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;
  const Studio = DJ.Studio;
  const P = Studio.prototype;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  let seq = 0;
  const uid = (p) => p + Date.now().toString(36) + (++seq).toString(36) + Math.floor(Math.random() * 1296).toString(36);

  /* --------------------------------------------------------------- storage */

  let dbp = null;
  function db() {
    if (!dbp) {
      dbp = new Promise((res, rej) => {
        const r = indexedDB.open('tdj-studio-audio', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    }
    return dbp;
  }
  const tx = async (mode, fn) => {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction('items', mode);
      const req = fn(t.objectStore('items'));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  };
  const dbPut = (rec) => tx('readwrite', (s) => s.put(rec));
  const dbGet = (id) => tx('readonly', (s) => s.get(id));
  const dbKeys = () => tx('readonly', (s) => s.getAllKeys());
  const dbDel = (id) => tx('readwrite', (s) => s.delete(id));

  // What plays when a clip is on an audio track.
  class AudioInst {
    constructor(ctx) { this.ctx = ctx; this.voices = new Set(); }
    allOff() {
      const t = this.ctx.currentTime;
      this.voices.forEach((v) => {
        try {
          const g = v.ga.gain;
          const cur = g.value;
          g.cancelScheduledValues(t);
          g.setValueAtTime(cur, t);
          g.linearRampToValueAtTime(0, t + 0.03);
          v.src.stop(t + 0.06);
        } catch (e) { /* already ended */ }
      });
    }
    destroy() { this.allOff(); }
  }
  Studio.AudioInst = AudioInst;

  /* ------------------------------------------------------------------ bank */

  P.audioDefaults = function (item) {
    return { id: item.id, name: item.name, off: 0, dur: item.sec, gain: 0, fi: 0, fo: 0, loop: false, xf: 0 };
  };

  P.importAudio = async function (file) {
    const ctx = this.app.engine.ctx;
    const buffer = await U.decodeAny(ctx, file);
    const id = uid('a');
    const name = String(file.name || 'audio').replace(/\.[^.]+$/, '').slice(0, 40);
    const item = { id, name, buffer, sec: buffer.duration };
    this.bank[id] = item;
    try {
      await dbPut({ id, name, blob: DJ.bufferWav(buffer) });
    } catch (e) {
      U.toast('"' + name + '" is kept for this session only (the browser would not store it)', 'bad');
    }
    return item;
  };

  P.referencedAudio = function () {
    const ids = new Set();
    const scan = (song) => (song.tracks || []).forEach((t) => (t.clips || []).forEach((c) => { if (c.audio) ids.add(c.audio.id); }));
    scan(this.song);
    const all = U.store.get('studioSongs', {});
    const mine = new Set(ids);
    Object.keys(all).forEach((k) => scan(all[k]));
    return { current: mine, all: ids };
  };

  // Decode whatever the current song needs from storage. Called at start-up and after a load.
  P.restoreAudio = async function () {
    const ctx = this.app.engine && this.app.engine.ctx;
    if (!ctx) return;
    const ref = this.referencedAudio();
    let changed = false;
    for (const id of ref.current) {
      if (this.bank[id]) continue;
      try {
        const rec = await dbGet(id);
        if (!rec) continue;
        const buffer = await ctx.decodeAudioData(await rec.blob.arrayBuffer());
        this.bank[id] = { id, name: rec.name, buffer, sec: buffer.duration };
        changed = true;
      } catch (e) {
        U.report('studio audio restore: ' + (e && e.message));
      }
    }
    if (!this.pruned) {
      // Once per session: drop stored files no saved song uses and nothing on screen uses.
      this.pruned = true;
      try {
        const keys = await dbKeys();
        for (const k of keys) if (!ref.all.has(k) && !this.bank[k]) await dbDel(k);
      } catch (e) { /* storage is best effort */ }
    }
    if (changed) this.emit('audio');
  };

  P.peaks = function (id) {
    const item = this.bank[id];
    if (!item) return null;
    if (item.pk) return item.pk;
    const N = 4096;
    const pk = new Float32Array(N);
    const b = item.buffer;
    const step = Math.max(1, Math.floor(b.length / N));
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < N; i++) {
        let m = pk[i];
        const e = Math.min(b.length, (i + 1) * step);
        for (let j = i * step; j < e; j += 4) { const v = Math.abs(d[j]); if (v > m) m = v; }
        pk[i] = m;
      }
    }
    item.pk = pk;
    return pk;
  };

  P.regionPeak = function (a) {
    const item = this.bank[a.id];
    if (!item) return 0;
    const b = item.buffer;
    const s0 = Math.floor(clamp(a.off, 0, b.duration) * b.sampleRate);
    const s1 = Math.min(b.length, Math.floor((a.off + a.dur) * b.sampleRate));
    let m = 0;
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = s0; i < s1; i++) { const v = Math.abs(d[i]); if (v > m) m = v; }
    }
    return m;
  };

  /* ----------------------------------------------------------------- clips */

  P.clipLenFor = function (sec) {
    return Math.max(0.25, Math.round((sec / this.spb) * 4) / 4);
  };

  // Place a bank item on an audio track at a beat, nudged right of anything already there.
  P.addAudioClip = function (trackId, item, startBeat) {
    const t = this.track(trackId);
    if (!t || t.type !== 'audio') return null;
    const len = this.clipLenFor(item.sec);
    let start = Math.max(0, Math.round(startBeat * 4) / 4);
    for (let guard = 0; guard < 200 && !this.clipFree(trackId, null, start, len); guard++) {
      const hit = t.clips.find((o) => start < o.start + o.len - 1e-9 && o.start < start + len - 1e-9);
      start = hit ? hit.start + hit.len : start + 1;
    }
    const c = { id: uid('c'), start, len, notes: [], audio: this.audioDefaults(item) };
    t.clips.push(c);
    this.selTrack = trackId;
    this.selClip = c.id;
    return c;
  };

  P.importFiles = async function (files, opt) {
    opt = opt || {};
    const list = Array.from(files || []).filter((f) => U.isAudioFile(f));
    if (!list.length) { U.toast('No audio files there', 'bad'); return; }
    U.toast('Loading ' + list.length + ' sound' + (list.length > 1 ? 's' : '') + '…');
    let target = opt.trackId ? this.track(opt.trackId) : null;
    if (target && target.type !== 'audio') target = null;
    let start = opt.start || 0;
    let done = 0;
    for (const f of list) {
      try {
        const item = await this.importAudio(f);
        const tr = target || this.addTrack('audio', item.name);
        const c = this.addAudioClip(tr.id, item, target ? start : 0);
        if (target && c) start = c.start + c.len;
        done++;
      } catch (e) {
        U.toast('Could not read ' + f.name, 'bad');
        U.report('studio import: ' + (e && e.message));
      }
    }
    this.emit('song');
    if (done) U.toast(done + ' sound' + (done > 1 ? 's' : '') + ' added', 'ok');
  };

  /* -------------------------------------------------------------- playback */

  // The audio a clip plays: the used stretch of the file, or a crossfaded copy of it when
  // the clip loops with a crossfade (the end blends into the start, so the seam disappears).
  P.clipBuffer = function (a) {
    const item = this.bank[a.id];
    if (!item) return null;
    const b = item.buffer;
    const off = clamp(a.off, 0, Math.max(0, b.duration - 0.02));
    const dur = clamp(a.dur, 0.02, b.duration - off);
    const xf = a.loop ? Math.min(a.xf || 0, dur / 2 - 0.01) : 0;
    if (!(xf > 0.001)) return { buffer: b, start: off, dur, processed: false };
    const key = a.id + '|' + off.toFixed(3) + '|' + dur.toFixed(3) + '|' + xf.toFixed(3);
    if (!this.xfCache) this.xfCache = new Map();
    let hit = this.xfCache.get(key);
    if (!hit) {
      const sr = b.sampleRate;
      const nf = Math.round(dur * sr);
      const xn = Math.round(xf * sr);
      const n = nf - xn;
      const s0 = Math.round(off * sr);
      const nb = new AudioBuffer({ length: n, numberOfChannels: b.numberOfChannels, sampleRate: sr });
      for (let c = 0; c < b.numberOfChannels; c++) {
        const src = b.getChannelData(c);
        const dst = nb.getChannelData(c);
        for (let i = 0; i < n; i++) dst[i] = src[s0 + i];
        for (let i = 0; i < xn; i++) {
          const w = (i / xn) * Math.PI / 2;
          dst[i] = src[s0 + i] * Math.sin(w) + src[s0 + nf - xn + i] * Math.cos(w);
        }
      }
      hit = { buffer: nb, start: 0, dur: n / sr, processed: true };
      this.xfCache.set(key, hit);
      if (this.xfCache.size > 8) this.xfCache.delete(this.xfCache.keys().next().value);
    }
    return hit;
  };

  // Start one clip voice: at `when` on the graph's clock, `offsetSec` into the clip,
  // for `playSec` seconds.
  P.startClipVoice = function (g, st, a, when, offsetSec, playSec) {
    const cb = this.clipBuffer(a);
    if (!cb) return null;
    const ctx = g.ctx;
    let pos;
    let secs = playSec;
    const src = ctx.createBufferSource();
    src.buffer = cb.buffer;
    if (a.loop) {
      src.loop = true;
      src.loopStart = cb.processed ? 0 : cb.start;
      src.loopEnd = cb.processed ? cb.dur : cb.start + cb.dur;
      pos = (cb.processed ? 0 : cb.start) + (offsetSec % cb.dur);
    } else {
      const avail = cb.dur - offsetSec;
      if (avail <= 0.003) return null;
      secs = Math.min(secs, avail);
      pos = cb.start + offsetSec;
    }
    if (secs <= 0.003) return null;
    const ga = ctx.createGain();
    const g0 = Math.pow(10, clamp(a.gain || 0, -60, 24) / 20);
    const T0 = when;
    const T1 = when + secs;
    const fi = Math.max(0, a.fi || 0);
    let rampEnd;
    if (offsetSec < fi) {
      ga.gain.setValueAtTime(g0 * (offsetSec / fi), T0);
      rampEnd = T0 + (fi - offsetSec);
      ga.gain.linearRampToValueAtTime(g0, rampEnd);
    } else {
      ga.gain.setValueAtTime(0, T0);
      rampEnd = T0 + 0.004;
      ga.gain.linearRampToValueAtTime(g0, rampEnd);
    }
    const fo = Math.max(0.006, a.fo || 0);
    const fs = Math.max(rampEnd, T1 - fo);
    if (fs < T1) {
      ga.gain.setValueAtTime(g0, fs);
      ga.gain.linearRampToValueAtTime(0, T1);
    }
    src.connect(ga);
    ga.connect(st.in);
    src.start(T0, pos);
    src.stop(T1 + 0.02);
    const voice = { src, ga };
    st.inst.voices.add(voice);
    src.onended = () => {
      st.inst.voices.delete(voice);
      try { src.disconnect(); ga.disconnect(); } catch (e) { /* gone */ }
    };
    return voice;
  };

  // Called for every look-ahead slice [a, b) (and once for the whole song when exporting).
  // `fresh` is true on the first slice after play, seek or loop wrap: clips already under
  // way then start part-way in. `limitEnd` cuts clips at the loop end while looping.
  P.scheduleAudio = function (g, song, a, b, mapTime, fresh, limitEnd) {
    const spb = 60 / song.bpm;
    song.tracks.forEach((t) => {
      if (t.type !== 'audio') return;
      const st = g.strips[t.id];
      if (!st) return;
      t.clips.forEach((c) => {
        if (!c.audio) return;
        const end = c.start + c.len;
        let startBeat;
        if (c.start >= a - 1e-9 && c.start < b - 1e-9) startBeat = c.start;
        else if (fresh && c.start < a && end > a + 1e-9) startBeat = a;
        else return;
        const cut = limitEnd != null && startBeat < limitEnd ? Math.min(end, limitEnd) : end;
        const playSec = (cut - startBeat) * spb;
        if (playSec < 0.006) return;
        this.startClipVoice(g, st, c.audio, mapTime(startBeat), (startBeat - c.start) * spb, playSec);
      });
    });
  };

  // Hear a clip right now, through its track (so its gain, filters, pan and sends apply).
  P.auditionClip = function (trackId, clipId) {
    const g = this.ensure();
    const t = this.track(trackId);
    const c = this.clipOf(trackId, clipId);
    if (!g || !t || !c || !c.audio) return false;
    this.app.engine.resume();
    const st = g.strips[trackId];
    this.stopAudition();
    const v = this.startClipVoice(g, st, c.audio, g.ctx.currentTime + 0.03, 0, Math.min(c.len * this.spb, 120));
    this.auditioning = v ? trackId : null;
    return !!v;
  };

  P.stopAudition = function () {
    const g = this.graph;
    if (g && this.auditioning && g.strips[this.auditioning]) g.strips[this.auditioning].inst.allOff();
    this.auditioning = null;
  };

  // Gain that brings the used part of a clip to -1 dBFS.
  P.normalizeGain = function (a) {
    const pk = this.regionPeak(a);
    if (pk < 1e-5) return 0;
    return clamp(Math.round((-1 - 20 * Math.log10(pk)) * 10) / 10, -30, 24);
  };
})();
