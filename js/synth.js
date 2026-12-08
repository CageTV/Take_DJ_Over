/* TDJ Subtractor: an eight-voice subtractive synth built from Web Audio nodes.
 *
 * Two oscillators and a noise source feed a resonant filter and an amplifier; each
 * has its own ADSR envelope, one LFO can bend pitch, cutoff and level, and a
 * portamento glides between notes. Everything here is original code: no samples,
 * no data from any other instrument.
 *
 * SynthEngine only needs a BaseAudioContext and a destination node, so it also
 * runs on an OfflineAudioContext (that is how it is tested without a speaker).
 */
(function () {
  'use strict';
  const DJ = (window.DJ = window.DJ || {});

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const mtof = (n) => 440 * Math.pow(2, (n - 69) / 12);

  /* ------------------------------------------------------------ waveforms */

  // Each wave is a list of harmonic amplitudes (index 0 is the fundamental), built
  // into a PeriodicWave. The first four use the browser's own shapes.
  function series(n, f) {
    const a = [];
    for (let k = 1; k <= n; k++) a.push(f(k));
    return a;
  }
  const WAVES = [
    { id: 'saw', name: 'Saw', native: 'sawtooth' },
    { id: 'square', name: 'Square', native: 'square' },
    { id: 'tri', name: 'Triangle', native: 'triangle' },
    { id: 'sine', name: 'Sine', native: 'sine' },
    { id: 'pulse25', name: 'Pulse 25%', h: series(60, (k) => Math.sin(Math.PI * k * 0.25) / k) },
    { id: 'pulse12', name: 'Pulse 12%', h: series(60, (k) => Math.sin(Math.PI * k * 0.125) / k) },
    { id: 'softsaw', name: 'Soft saw', h: series(24, (k) => 1 / (k * k * 0.35 + k * 0.65)) },
    { id: 'hollow', name: 'Hollow', h: series(40, (k) => (k % 2 ? 1 / k : 0) * (k > 1 ? 1.4 : 1)) },
    { id: 'organ', name: 'Organ', h: [1, 0.85, 0.55, 0.5, 0, 0.3, 0, 0.22, 0, 0.12] },
    { id: 'reed', name: 'Reed', h: [1, 0.2, 0.75, 0.15, 0.55, 0.12, 0.4, 0.1, 0.28, 0.08, 0.18, 0.05] },
    { id: 'vowel', name: 'Vowel', h: series(28, (k) => (1 / k) * (1 + 3.5 * Math.exp(-Math.pow((k - 5) / 1.6, 2)) + 2.4 * Math.exp(-Math.pow((k - 11) / 2, 2)))) },
    { id: 'glass', name: 'Glass', h: [1, 0, 0, 0.7, 0, 0, 0.5, 0, 0, 0.35, 0, 0, 0.25] },
    { id: 'buzz', name: 'Buzz', h: series(50, () => 1) },
    { id: 'marimba', name: 'Marimba', h: [1, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0.18] },
  ];
  const WAVE_BY_ID = {};
  WAVES.forEach((w) => (WAVE_BY_ID[w.id] = w));

  /* -------------------------------------------------------------- patches */

  const PARAMS = {
    // id: [min, max, default]
    o1wave: null, o2wave: null, ftype: null, lwave: null,
    o1oct: [-2, 2, 0],
    o1lvl: [0, 1, 0.8],
    o2semi: [-24, 24, 0],
    o2fine: [-100, 100, 6],
    o2lvl: [0, 1, 0.55],
    noise: [0, 1, 0],
    fcut: [0, 1, 0.62],
    fres: [0, 1, 0.2],
    fkey: [0, 1, 0.4],
    fenv: [-1, 1, 0.35],
    fa: [0, 1, 0.01], fd: [0, 1, 0.35], fs: [0, 1, 0.3], fr: [0, 1, 0.25],
    aa: [0, 1, 0.01], ad: [0, 1, 0.3], as: [0, 1, 0.8], ar: [0, 1, 0.22],
    lrate: [0, 1, 0.35],
    lpitch: [0, 1, 0],
    lcut: [0, 1, 0],
    lamp: [0, 1, 0],
    glide: [0, 1, 0],
    level: [0, 1, 0.8],
    bend: [1, 12, 2],
    voices: [1, 16, 8],
  };
  const CHOICES = {
    o1wave: 'saw', o2wave: 'saw', ftype: 'lp24', lwave: 'sine',
  };
  const FILTER_TYPES = [
    { id: 'lp24', name: 'LP 24 dB' },
    { id: 'lp12', name: 'LP 12 dB' },
    { id: 'bp', name: 'Band pass' },
    { id: 'hp', name: 'High pass' },
    { id: 'notch', name: 'Notch' },
  ];
  const LFO_WAVES = [
    { id: 'sine', name: 'Sine' },
    { id: 'triangle', name: 'Triangle' },
    { id: 'square', name: 'Square' },
    { id: 'sawtooth', name: 'Saw' },
  ];

  function initPatch() {
    const p = {};
    Object.keys(PARAMS).forEach((k) => {
      p[k] = PARAMS[k] ? PARAMS[k][2] : CHOICES[k];
    });
    return p;
  }
  function patch(over) {
    return Object.assign(initPatch(), over);
  }

  // Factory patches, aimed at the room this app lives in: deep sub bass, plucks and
  // pads for midnight afro house, plus a few classics so every knob has a home.
  const FACTORY = {
    'Init': initPatch(),
    'Deep Sub': patch({ o1wave: 'sine', o1lvl: 0.9, o2wave: 'tri', o2semi: -12, o2fine: 0, o2lvl: 0.55, fcut: 0.34, fres: 0.12, fkey: 0.2, fenv: 0.15, fd: 0.2, fs: 0.2, aa: 0.003, ad: 0.4, as: 0.85, ar: 0.12, voices: 2, glide: 0.08 }),
    'Afro Bass': patch({ o1wave: 'saw', o1lvl: 0.75, o2wave: 'square', o2semi: -12, o2fine: 4, o2lvl: 0.6, fcut: 0.3, fres: 0.34, fkey: 0.5, fenv: 0.55, fa: 0, fd: 0.22, fs: 0.05, fr: 0.12, aa: 0.002, ad: 0.25, as: 0.7, ar: 0.1, voices: 2 }),
    'Marimba Pluck': patch({ o1wave: 'marimba', o1lvl: 0.9, o2wave: 'sine', o2semi: 12, o2fine: 0, o2lvl: 0.3, fcut: 0.55, fres: 0.1, fkey: 0.8, fenv: 0.3, fd: 0.18, fs: 0, aa: 0.001, ad: 0.3, as: 0, ar: 0.3, level: 0.75 }),
    'Warm Pad': patch({ o1wave: 'softsaw', o1lvl: 0.7, o2wave: 'softsaw', o2semi: 0, o2fine: 14, o2lvl: 0.7, fcut: 0.45, fres: 0.12, fkey: 0.5, fenv: 0.2, fa: 0.55, fd: 0.6, fs: 0.6, fr: 0.6, aa: 0.5, ad: 0.5, as: 0.85, ar: 0.65, lrate: 0.22, lpitch: 0.04, lcut: 0.12, level: 0.6 }),
    'Glass Keys': patch({ o1wave: 'glass', o1lvl: 0.8, o2wave: 'tri', o2semi: 12, o2fine: 3, o2lvl: 0.4, fcut: 0.7, fres: 0.08, fkey: 0.7, fenv: 0.2, fd: 0.3, fs: 0.2, aa: 0.002, ad: 0.55, as: 0.2, ar: 0.5 }),
    'Organ Stab': patch({ o1wave: 'organ', o1lvl: 0.85, o2wave: 'organ', o2semi: 12, o2fine: 0, o2lvl: 0.35, fcut: 0.78, fres: 0.05, fkey: 0.6, fenv: 0, aa: 0.002, ad: 0.2, as: 0.8, ar: 0.08, lrate: 0.5, lamp: 0.08 }),
    'Rave Hoover': patch({ o1wave: 'saw', o1lvl: 0.8, o2wave: 'saw', o2semi: 0, o2fine: 28, o2lvl: 0.8, fcut: 0.5, fres: 0.45, fkey: 0.6, fenv: 0.4, fd: 0.4, fs: 0.5, aa: 0.02, ad: 0.4, as: 0.85, ar: 0.3, lrate: 0.45, lpitch: 0.12, glide: 0.12, bend: 12, level: 0.6 }),
    'Acid Lead': patch({ o1wave: 'saw', o1lvl: 0.9, o2wave: 'square', o2semi: 0, o2fine: 0, o2lvl: 0, fcut: 0.3, fres: 0.72, fkey: 0.3, fenv: 0.8, fa: 0, fd: 0.22, fs: 0, fr: 0.1, aa: 0.001, ad: 0.3, as: 0.75, ar: 0.08, voices: 1, glide: 0.2, level: 0.6 }),
    'Vowel Lead': patch({ o1wave: 'vowel', o1lvl: 0.85, o2wave: 'reed', o2semi: 12, o2fine: 7, o2lvl: 0.3, fcut: 0.7, fres: 0.2, fkey: 0.6, fenv: 0.15, aa: 0.04, ad: 0.3, as: 0.85, ar: 0.3, lrate: 0.5, lpitch: 0.05, glide: 0.1, voices: 4 }),
    'Noise Hat': patch({ o1lvl: 0, o2lvl: 0, noise: 0.9, ftype: 'hp', fcut: 0.8, fres: 0.15, fkey: 0, fenv: 0, aa: 0, ad: 0.06, as: 0, ar: 0.05 }),
    'Wobble': patch({ o1wave: 'square', o1lvl: 0.8, o2wave: 'saw', o2semi: -12, o2fine: 5, o2lvl: 0.7, fcut: 0.4, fres: 0.5, fkey: 0.3, fenv: 0, lwave: 'triangle', lrate: 0.5, lcut: 0.65, aa: 0.005, ad: 0.3, as: 0.9, ar: 0.12, voices: 2 }),
  };

  /* ------------------------------------------------------- param mapping */

  // Knobs run 0-1; these turn them into musical values.
  const cutHz = (v) => 25 * Math.pow(640, clamp(v, 0, 1)); // 25 Hz .. 16 kHz
  const envTime = (v, max) => 0.001 + Math.pow(clamp(v, 0, 1), 2.6) * max; // seconds
  const lfoHz = (v) => 0.1 * Math.pow(300, clamp(v, 0, 1)); // 0.1 .. 30 Hz
  const glideSec = (v) => Math.pow(clamp(v, 0, 1), 2) * 1.5;

  /* --------------------------------------------------------------- engine */

  class SynthEngine {
    constructor(ctx, destination) {
      this.ctx = ctx;
      this.out = ctx.createGain();
      this.out.gain.value = 0.5;
      // Soft clipper: a full chord on a loud patch bends gently here instead of
      // slamming the master limiter.
      const curve = new Float32Array(4096);
      for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / (curve.length - 1)) * 2 - 1);
      this.shaper = ctx.createWaveShaper();
      this.shaper.curve = curve;
      this.shaper.oversample = '2x';
      this.out.connect(this.shaper);
      this.shaper.connect(destination);

      this.p = initPatch();
      this.voices = []; // {note, osc1, osc2, ..., age, held, released}
      this.age = 0;
      this.sustain = false;
      this.sustained = new Set();
      this.bendSemis = 0; // current wheel position in semitones
      this.mod = 0; // mod wheel 0-1, adds to the LFO amounts
      this.lastFreq = null;
      this.waves = {};

      // Shared LFO and the three busses it fans out to. Each bus is a gain node
      // the LFO feeds; every voice taps the ones it needs.
      this.lfo = ctx.createOscillator();
      this.lfo.type = 'sine';
      this.lfo.frequency.value = 4;
      this.lfoPitch = ctx.createGain(); // cents
      this.lfoCut = ctx.createGain(); // cents
      this.lfoAmp = ctx.createGain(); // linear, around 0
      this.lfo.connect(this.lfoPitch);
      this.lfo.connect(this.lfoCut);
      this.lfo.connect(this.lfoAmp);
      this.lfo.start();

      // One second of looped white noise, shared by every voice.
      const len = ctx.sampleRate;
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      let seed = 22222;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        d[i] = (seed / 4294967296) * 2 - 1;
      }

      this.setAll(this.p);
    }

    wave(id) {
      const w = WAVE_BY_ID[id] || WAVES[0];
      if (w.native) return w.native;
      if (!this.waves[w.id]) {
        const real = new Float32Array(w.h.length + 1);
        const imag = new Float32Array(w.h.length + 1);
        for (let i = 0; i < w.h.length; i++) imag[i + 1] = w.h[i];
        this.waves[w.id] = this.ctx.createPeriodicWave(real, imag);
      }
      return this.waves[w.id];
    }

    setWave(osc, id) {
      const w = this.wave(id);
      if (typeof w === 'string') osc.type = w;
      else osc.setPeriodicWave(w);
    }

    /* ------------------------------------------------------ parameters */

    setAll(p) {
      Object.keys(p).forEach((k) => {
        if (k in this.p) this.set(k, p[k]);
      });
    }

    set(key, value) {
      if (!(key in this.p)) return;
      if (PARAMS[key]) value = clamp(Number(value), PARAMS[key][0], PARAMS[key][1]);
      this.p[key] = value;
      const t = this.ctx.currentTime;
      const p = this.p;
      switch (key) {
        case 'level':
          this.out.gain.setTargetAtTime(Math.pow(p.level, 2) * 0.7, t, 0.015);
          break;
        case 'lwave':
          this.lfo.type = LFO_WAVES.some((w) => w.id === value) ? value : 'sine';
          break;
        case 'lrate':
          this.lfo.frequency.setTargetAtTime(lfoHz(p.lrate), t, 0.02);
          break;
        case 'lpitch':
        case 'lcut':
        case 'lamp':
        case 'noise':
          this.lfoPitch.gain.setTargetAtTime(this.lfoPitchCents(), t, 0.02);
          this.lfoCut.gain.setTargetAtTime(this.lfoCutCents(), t, 0.02);
          this.lfoAmp.gain.setTargetAtTime(this.lfoAmpDepth(), t, 0.02);
          this.voices.forEach((v) => {
            v.noiseGain.gain.setTargetAtTime(p.noise * 0.5, t, 0.01);
          });
          break;
        case 'o1wave':
          this.voices.forEach((v) => this.setWave(v.osc1, p.o1wave));
          break;
        case 'o2wave':
          this.voices.forEach((v) => this.setWave(v.osc2, p.o2wave));
          break;
        case 'o1lvl':
        case 'o2lvl':
          this.voices.forEach((v) => {
            v.g1.gain.setTargetAtTime(p.o1lvl * 0.5, t, 0.01);
            v.g2.gain.setTargetAtTime(p.o2lvl * 0.5, t, 0.01);
          });
          break;
        case 'o2semi':
        case 'o2fine':
          this.voices.forEach((v) => v.osc2.detune.setTargetAtTime(this.o2Cents() + this.bendSemis * 100, t, 0.01));
          break;
        case 'ftype':
          this.voices.forEach((v) => this.applyFilterType(v));
          break;
        case 'fcut':
        case 'fres':
        case 'fkey':
          this.voices.forEach((v) => this.applyFilter(v, true));
          break;
        case 'fenv':
          this.voices.forEach((v) => v.envAmt.gain.setTargetAtTime(this.envCents(), t, 0.01));
          break;
        case 'voices':
          while (this.voices.filter((v) => !v.released).length > p.voices) this.stealOldest();
          break;
        default:
      }
    }

    lfoPitchCents() { return this.p.lpitch * 100 + this.mod * 60; } // up to a semitone, wheel adds more
    lfoCutCents() { return this.p.lcut * 4800; }
    lfoAmpDepth() { return this.p.lamp * 0.5; }
    o2Cents() { return this.p.o2semi * 100 + this.p.o2fine; }
    envCents() { return this.p.fenv * 7200; } // +/- 6 octaves

    /* ----------------------------------------------------------- voices */

    applyFilterType(v) {
      const type = this.p.ftype;
      const t1 = type === 'bp' ? 'bandpass' : type === 'hp' ? 'highpass' : type === 'notch' ? 'notch' : 'lowpass';
      v.f1.type = t1;
      v.f2.type = t1;
      // Second stage only does work in the 24 dB mode.
      v.f2Gain.gain.value = type === 'lp24' ? 1 : 0;
      v.f2.frequency.value = v.f1.frequency.value;
      v.bypass.gain.value = type === 'lp24' ? 0 : 1;
    }

    keyedHz(note) {
      // Key tracking: at 100 % the cutoff follows the keyboard around middle C.
      return clamp(cutHz(this.p.fcut) * Math.pow(2, (this.p.fkey * (note - 60)) / 12), 20, 19000);
    }

    applyFilter(v, smooth) {
      const t = this.ctx.currentTime;
      const hz = this.keyedHz(v.note);
      // Web Audio reads low/high-pass resonance in dB and band/notch Q as a plain
      // ratio. A 24 dB slope is two 12 dB stages, so each takes a share of the peak.
      const r = clamp(this.p.fres, 0, 1);
      const type = this.p.ftype;
      let q;
      if (type === 'bp' || type === 'notch') q = 0.7 + r * r * 14;
      else q = r * r * (type === 'lp24' ? 14 : 22);
      [v.f1, v.f2].forEach((f) => {
        if (smooth) f.frequency.setTargetAtTime(hz, t, 0.01);
        else f.frequency.setValueAtTime(hz, t);
        f.Q.setTargetAtTime(q, t, 0.01);
      });
    }

    stealOldest() {
      const live = this.voices.filter((v) => !v.stolen);
      if (!live.length) return;
      // Prefer a voice already fading, else the oldest.
      live.sort((a, b) => (b.released - a.released) || (a.age - b.age));
      this.kill(live[0], 0.02);
    }

    kill(v, fade) {
      if (v.stolen) return;
      v.stolen = true;
      const t = this.ctx.currentTime;
      const g = v.vca.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + fade);
      this.dispose(v, t + fade + 0.03);
    }

    dispose(v, when) {
      [v.osc1, v.osc2, v.noise, v.envSrc].forEach((n) => {
        try { n.stop(when); } catch (e) { /* already stopped */ }
      });
      const done = () => {
        (v.taps || []).forEach((x) => { try { x[0].disconnect(x[1]); } catch (e) { /* already gone */ } });
        try { v.vca.disconnect(); } catch (e) { /* already gone */ }
        const i = this.voices.indexOf(v);
        if (i >= 0) this.voices.splice(i, 1);
      };
      v.osc1.onended = done;
    }

    /* ------------------------------------------------------------ notes */

    noteOn(note, velocity, when) {
      const t = when != null ? when : this.ctx.currentTime;

      // Same key struck again: restart that voice rather than doubling it.
      const same = this.voices.find((v) => v.note === note && !v.stolen);
      if (same) this.kill(same, 0.01);

      const count = () => this.voices.filter((x) => !x.stolen).length;
      while (count() >= this.p.voices) this.stealOldest();
      return this._build(note, velocity, t);
    }

    // Sequencer notes: one call places the whole note (start and release) at exact
    // times, with no stealing, so a note scheduled for later never cuts a sounding one.
    schedule(note, velocity, when, dur) {
      const end = when + Math.max(0.02, dur);
      const now = this.ctx.currentTime;
      this.seqVoices = (this.seqVoices || []).filter((x) => x.end > now - 0.5);
      // Respect the polyphony limit: when it is full at this moment, the oldest
      // sounding note is cut short, so a mono bass line stays mono.
      const sounding = this.seqVoices.filter((x) => x.start <= when + 1e-6 && x.end > when + 1e-6);
      sounding.sort((a, b) => a.start - b.start);
      while (sounding.length >= this.p.voices) {
        const o = sounding.shift();
        this.cutAt(o.v, when);
        o.end = when;
      }
      const v = this._build(note, velocity, when, true);
      v.seq = true;
      this.release(v, end);
      this.seqVoices.push({ v, start: when, end });
      return v;
    }

    cutAt(v, t) {
      const g = v.vca.gain;
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t);
      else g.cancelScheduledValues(t);
      g.linearRampToValueAtTime(0, t + 0.015);
      v.released = 1;
      this.dispose(v, t + 0.05);
    }

    // lean: a sequencer note only builds the nodes this patch can actually hear
    // (no noise source at 0 %, no second oscillator at 0 %, one filter stage when the
    // slope is 12 dB, no LFO taps at 0 %). Patch changes then reach the next note, not
    // the ringing one, which is how a sequencer track behaves anyway.
    _build(note, velocity, t, lean) {
      const ctx = this.ctx;
      const p = this.p;
      const useO2 = !lean || p.o2lvl > 0.001;
      const useNoise = !lean || p.noise > 0.001;
      const twoPole = !lean || p.ftype === 'lp24';
      const useBypass = !lean || p.ftype !== 'lp24';
      const useEnv = !lean || Math.abs(p.fenv) > 0.001;
      const lfoP = !lean || p.lpitch > 0.001 || this.mod > 0.001;
      const lfoC = !lean || p.lcut > 0.001;
      const lfoA = !lean || p.lamp > 0.001;
      velocity = clamp(velocity == null ? 0.8 : velocity, 0.05, 1);
      const v = { note, age: ++this.age, released: 0, stolen: false, velocity };

      v.osc1 = ctx.createOscillator();
      v.osc2 = ctx.createOscillator();
      this.setWave(v.osc1, p.o1wave);
      this.setWave(v.osc2, p.o2wave);
      const f0 = mtof(note + p.o1oct * 12);
      const f1 = mtof(note);
      const glide = glideSec(p.glide);
      const from = this.lastFreq && glide > 0 ? this.lastFreq : null;
      const setFreq = (osc, hz, base) => {
        if (from) {
          osc.frequency.setValueAtTime(clamp(from * base, 8, 20000), t);
          osc.frequency.exponentialRampToValueAtTime(hz, t + glide);
        } else {
          osc.frequency.setValueAtTime(hz, t);
        }
      };
      setFreq(v.osc1, f0, Math.pow(2, p.o1oct));
      setFreq(v.osc2, f1, 1);
      v.osc1.detune.value = this.bendSemis * 100;
      v.osc2.detune.value = this.o2Cents() + this.bendSemis * 100;
      this.lastFreq = f1;

      v.g1 = ctx.createGain();
      v.g1.gain.value = p.o1lvl * 0.5;
      v.g2 = ctx.createGain();
      v.g2.gain.value = p.o2lvl * 0.5;
      v.noise = ctx.createBufferSource();
      v.noise.buffer = this.noiseBuf;
      v.noise.loop = true;
      v.noiseGain = ctx.createGain();
      v.noiseGain.gain.value = p.noise * 0.5;

      v.mix = ctx.createGain();
      v.osc1.connect(v.g1).connect(v.mix);
      if (useO2) v.osc2.connect(v.g2).connect(v.mix);
      if (useNoise) v.noise.connect(v.noiseGain).connect(v.mix);

      v.f1 = ctx.createBiquadFilter();
      v.f2 = ctx.createBiquadFilter();
      v.f2Gain = ctx.createGain();
      v.bypass = ctx.createGain();
      v.fOut = ctx.createGain();
      v.mix.connect(v.f1);
      if (twoPole) v.f1.connect(v.f2).connect(v.f2Gain).connect(v.fOut);
      if (useBypass) v.f1.connect(v.bypass).connect(v.fOut);
      this.applyFilterType(v);
      this.applyFilter(v, false);

      // Filter envelope: a constant source, scheduled like any envelope, scaled to
      // cents and wired into both filters' detune.
      v.envSrc = ctx.createConstantSource();
      v.envSrc.offset.value = 0;
      v.envAmt = ctx.createGain();
      v.envAmt.gain.value = this.envCents();
      if (useEnv) {
        v.envSrc.connect(v.envAmt);
        v.envAmt.connect(v.f1.detune);
        if (twoPole) v.envAmt.connect(v.f2.detune);
      }

      v.vca = ctx.createGain();
      v.vca.gain.value = 0;
      v.fOut.connect(v.vca);
      v.vca.connect(this.out);

      v.taps = [];
      const tap = (bus, param) => { bus.connect(param); v.taps.push([bus, param]); };
      if (lfoP) {
        tap(this.lfoPitch, v.osc1.detune);
        if (useO2) tap(this.lfoPitch, v.osc2.detune);
      }
      if (lfoC) {
        tap(this.lfoCut, v.f1.detune);
        if (twoPole) tap(this.lfoCut, v.f2.detune);
      }
      if (lfoA) tap(this.lfoAmp, v.vca.gain);

      // Envelopes. Time knobs are curved so the small end has room to work.
      const aA = envTime(p.aa, 4), aD = envTime(p.ad, 5), aS = p.as;
      const peak = 0.25 + velocity * 0.75;
      v.vca.gain.cancelScheduledValues(t);
      v.vca.gain.setValueAtTime(0, t);
      v.vca.gain.linearRampToValueAtTime(peak, t + aA);
      v.vca.gain.setTargetAtTime(peak * aS, t + aA, aD / 3);

      const fA = envTime(p.fa, 4), fD = envTime(p.fd, 5), fS = p.fs;
      v.envSrc.offset.cancelScheduledValues(t);
      v.envSrc.offset.setValueAtTime(0, t);
      v.envSrc.offset.linearRampToValueAtTime(1, t + fA);
      v.envSrc.offset.setTargetAtTime(fS, t + fA, fD / 3);

      v.osc1.start(t);
      if (useO2) v.osc2.start(t);
      if (useNoise) v.noise.start(t);
      if (useEnv) v.envSrc.start(t);
      v.born = t;
      this.voices.push(v);
      return v;
    }

    noteOff(note, when) {
      const t = when != null ? when : this.ctx.currentTime;
      if (this.sustain) {
        this.sustained.add(note);
        return;
      }
      this.voices.filter((v) => v.note === note && !v.released && !v.stolen).forEach((v) => this.release(v, t));
    }

    release(v, t) {
      v.released = 1;
      const p = this.p;
      const aR = envTime(p.ar, 6);
      const fR = envTime(p.fr, 6);
      const hold = (param) => {
        if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
        else {
          param.cancelScheduledValues(t);
          param.setValueAtTime(param.value, t);
        }
      };
      hold(v.vca.gain);
      v.vca.gain.setTargetAtTime(0, t, aR / 3);
      hold(v.envSrc.offset);
      v.envSrc.offset.setTargetAtTime(0, t, fR / 3);
      // After about five time constants the tail is inaudible.
      this.dispose(v, t + aR * 1.7 + 0.08);
    }

    setSustain(on) {
      this.sustain = !!on;
      if (!on) {
        const t = this.ctx.currentTime;
        this.sustained.forEach((n) => {
          this.voices.filter((v) => v.note === n && !v.released && !v.stolen).forEach((v) => this.release(v, t));
        });
        this.sustained.clear();
      }
    }

    // semis: -range..+range, from the pitch wheel
    setBend(semis) {
      this.bendSemis = semis;
      const t = this.ctx.currentTime;
      this.voices.forEach((v) => {
        v.osc1.detune.setTargetAtTime(semis * 100, t, 0.005);
        v.osc2.detune.setTargetAtTime(this.o2Cents() + semis * 100, t, 0.005);
      });
    }

    setMod(v) {
      this.mod = clamp(v, 0, 1);
      this.lfoPitch.gain.setTargetAtTime(this.lfoPitchCents(), this.ctx.currentTime, 0.02);
    }

    allOff() {
      const t = this.ctx.currentTime;
      this.sustain = false;
      this.sustained.clear();
      this.voices.slice().forEach((v) => this.kill(v, 0.03));
    }

    destroy() {
      this.allOff();
      try { this.lfo.stop(); this.out.disconnect(); this.shaper.disconnect(); } catch (e) { /* closed */ }
    }
  }

  SynthEngine.WAVES = WAVES;
  SynthEngine.FILTER_TYPES = FILTER_TYPES;
  SynthEngine.LFO_WAVES = LFO_WAVES;
  SynthEngine.PARAMS = PARAMS;
  SynthEngine.FACTORY = FACTORY;
  SynthEngine.initPatch = initPatch;
  SynthEngine.mtof = mtof;
  SynthEngine.fmt = { cutHz, lfoHz, glideSec, envTime };
  DJ.SynthEngine = SynthEngine;
})();
