/* TDJ Drums: a 16-pad drum machine whose sounds are all synthesized (oscillators,
 * shaped noise and envelopes), so it carries no samples. Like SynthEngine it only
 * needs a BaseAudioContext and a destination, so it renders offline too. */
(function () {
  'use strict';
  const DJ = (window.DJ = window.DJ || {});
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  const PADS = [
    { id: 'kick', name: 'Kick', key: 'Z' },
    { id: 'snare', name: 'Snare', key: 'X' },
    { id: 'clap', name: 'Clap', key: 'C' },
    { id: 'rim', name: 'Rim', key: 'V' },
    { id: 'hatc', name: 'Hat closed', key: 'A' },
    { id: 'hato', name: 'Hat open', key: 'S' },
    { id: 'shaker', name: 'Shaker', key: 'D' },
    { id: 'cow', name: 'Cowbell', key: 'F' },
    { id: 'tomh', name: 'Tom high', key: 'Q' },
    { id: 'tomm', name: 'Tom mid', key: 'W' },
    { id: 'toml', name: 'Tom low', key: 'E' },
    { id: 'conh', name: 'Conga hi', key: 'R' },
    { id: 'conl', name: 'Conga lo', key: 'T' },
    { id: 'ride', name: 'Ride', key: 'Y' },
    { id: 'crash', name: 'Crash', key: 'U' },
    { id: 'perc', name: 'Perc blip', key: 'I' },
  ];

  const defaultPad = () => ({ tune: 0, decay: 1, level: 1 }); // tune in semitones

  class DrumKit {
    constructor(ctx, destination) {
      this.ctx = ctx;
      this.out = ctx.createGain();
      this.out.gain.value = 0.9;
      this.out.connect(destination);
      this.pads = PADS.map(defaultPad);

      const len = ctx.sampleRate;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      let seed = 1337;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        d[i] = (seed / 4294967296) * 2 - 1;
      }
    }

    setPads(pads) {
      this.pads = PADS.map((_, i) => Object.assign(defaultPad(), (pads && pads[i]) || {}));
    }

    /* ---------------------------------------------------------- helpers */

    env(t, peak, decay, attack) {
      const g = this.ctx.createGain();
      const a = attack || 0.001;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + a);
      g.gain.exponentialRampToValueAtTime(0.0001, t + a + decay);
      return g;
    }

    tone(type, f0, f1, t, dur, peak, dest) {
      const o = this.ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f0, t);
      if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + Math.min(dur, 0.18));
      const g = this.env(t, peak, dur);
      o.connect(g).connect(dest);
      o.start(t);
      o.stop(t + dur + 0.05);
      return o;
    }

    noiseBurst(t, dur, peak, filterType, freq, q, dest) {
      const s = this.ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.value = freq;
      f.Q.value = q || 0.7;
      const g = this.env(t, peak, dur);
      s.connect(f).connect(g).connect(dest);
      s.start(t, Math.random() * 0.5);
      s.stop(t + dur + 0.05);
    }

    // Six detuned squares through a high band: the classic "metal" of hats and cymbals.
    metal(t, dur, peak, lo, dest) {
      const base = dur < 0.15 ? [304.4, 369.6, 540.1, 800.2] : [205.3, 304.4, 369.6, 522.7, 540.1, 800.2];
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = lo;
      const g = this.env(t, peak, dur);
      hp.connect(g).connect(dest);
      base.forEach((f) => {
        const o = this.ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = f * 1.9;
        const og = this.ctx.createGain();
        og.gain.value = 0.16;
        o.connect(og).connect(hp);
        o.start(t);
        o.stop(t + dur + 0.05);
      });
    }

    /* -------------------------------------------------------------- hit */

    hit(index, velocity, when) {
      const pad = this.pads[index];
      const spec = PADS[index];
      if (!pad || !spec) return;
      const ctx = this.ctx;
      const t = when != null ? when : ctx.currentTime;
      const vel = clamp(velocity == null ? 0.8 : velocity, 0.05, 1);
      const bus = ctx.createGain();
      bus.gain.value = vel * vel * pad.level;
      bus.connect(this.out);
      const k = Math.pow(2, pad.tune / 12); // pitch factor
      const dc = pad.decay; // decay factor

      switch (spec.id) {
        case 'kick':
          this.tone('sine', 165 * k, 46 * k, t, 0.42 * dc, 1, bus);
          this.tone('triangle', 330 * k, 80 * k, t, 0.05, 0.35, bus);
          this.noiseBurst(t, 0.012, 0.25, 'lowpass', 3000, 0.7, bus);
          break;
        case 'snare':
          this.tone('triangle', 215 * k, 160 * k, t, 0.13 * dc, 0.55, bus);
          this.tone('sine', 330 * k, 200 * k, t, 0.09 * dc, 0.3, bus);
          this.noiseBurst(t, 0.2 * dc, 0.8, 'bandpass', 2400 * k, 0.6, bus);
          break;
        case 'clap':
          [0, 0.011, 0.022].forEach((o) => this.noiseBurst(t + o, 0.018, 0.55, 'bandpass', 1500 * k, 1.1, bus));
          this.noiseBurst(t + 0.033, 0.19 * dc, 0.6, 'bandpass', 1350 * k, 0.9, bus);
          break;
        case 'rim':
          this.tone('triangle', 1750 * k, 1500 * k, t, 0.03 * dc, 0.6, bus);
          this.tone('square', 480 * k, 440 * k, t, 0.025 * dc, 0.3, bus);
          this.noiseBurst(t, 0.02, 0.3, 'highpass', 2500, 0.7, bus);
          break;
        case 'hatc':
          this.metal(t, 0.06 * dc, 0.5, 7000 * k, bus);
          this.noiseBurst(t, 0.05 * dc, 0.35, 'highpass', 8000 * k, 0.7, bus);
          break;
        case 'hato':
          this.metal(t, 0.38 * dc, 0.45, 6500 * k, bus);
          this.noiseBurst(t, 0.3 * dc, 0.3, 'highpass', 7500 * k, 0.7, bus);
          break;
        case 'shaker': {
          const s = ctx.createBufferSource();
          s.buffer = this.noise;
          s.loop = true;
          const f = ctx.createBiquadFilter();
          f.type = 'bandpass';
          f.frequency.value = 6500 * k;
          f.Q.value = 1.4;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.5, t + 0.022);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.022 + 0.07 * dc);
          s.connect(f).connect(g).connect(bus);
          s.start(t, Math.random() * 0.5);
          s.stop(t + 0.2 * dc + 0.05);
          break;
        }
        case 'cow': {
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 700 * k;
          bp.Q.value = 1.2;
          const g = this.env(t, 0.6, 0.32 * dc);
          bp.connect(g).connect(bus);
          [562, 845].forEach((f) => {
            const o = ctx.createOscillator();
            o.type = 'square';
            o.frequency.value = f * k;
            o.connect(bp);
            o.start(t);
            o.stop(t + 0.4 * dc + 0.05);
          });
          break;
        }
        case 'tomh':
        case 'tomm':
        case 'toml': {
          const base = spec.id === 'tomh' ? 215 : spec.id === 'tomm' ? 150 : 105;
          this.tone('sine', base * 1.5 * k, base * k, t, 0.35 * dc, 0.9, bus);
          this.noiseBurst(t, 0.015, 0.25, 'bandpass', 1500, 0.8, bus);
          break;
        }
        case 'conh':
        case 'conl': {
          const base = spec.id === 'conh' ? 380 : 270;
          this.tone('sine', base * 1.18 * k, base * k, t, 0.26 * dc, 0.8, bus);
          this.tone('triangle', base * 2.3 * k, base * 2 * k, t, 0.06, 0.2, bus);
          this.noiseBurst(t, 0.015, 0.3, 'bandpass', 2200, 1, bus);
          break;
        }
        case 'ride':
          this.metal(t, 0.9 * dc, 0.4, 5200 * k, bus);
          this.tone('triangle', 3400 * k, 3300 * k, t, 0.5 * dc, 0.12, bus);
          break;
        case 'crash':
          this.metal(t, 1.5 * dc, 0.5, 4200 * k, bus);
          this.noiseBurst(t, 1.3 * dc, 0.4, 'highpass', 4500 * k, 0.7, bus);
          break;
        case 'perc': {
          const o = ctx.createOscillator();
          const m = ctx.createOscillator();
          const mg = ctx.createGain();
          o.frequency.value = 520 * k;
          m.frequency.value = 780 * k;
          mg.gain.setValueAtTime(420 * k, t);
          mg.gain.exponentialRampToValueAtTime(1, t + 0.12 * dc);
          m.connect(mg).connect(o.frequency);
          const g = this.env(t, 0.7, 0.14 * dc);
          o.connect(g).connect(bus);
          o.start(t);
          m.start(t);
          o.stop(t + 0.25 * dc);
          m.stop(t + 0.25 * dc);
          break;
        }
        default:
      }
    }
  }

  DrumKit.PADS = PADS;
  DJ.DrumKit = DrumKit;
})();
