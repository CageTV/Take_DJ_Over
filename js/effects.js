/* Per-deck insert effects: one selectable unit with a wet/dry blend. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  const TYPES = ['NONE', 'DELAY', 'REVERB', 'FLANGER', 'PHASER', 'CRUSH', 'STUTTER'];

  class FXUnit {
    constructor(ctx) {
      this.ctx = ctx;
      this.input = ctx.createGain();
      this.output = ctx.createGain();
      this.dry = ctx.createGain();
      this.wet = ctx.createGain();
      this.wetIn = ctx.createGain();

      this.input.connect(this.dry);
      this.dry.connect(this.output);
      this.input.connect(this.wetIn);
      this.wet.connect(this.output);

      this.type = 'NONE';
      this.amount = 0;
      this.division = 0.5;
      this.bpm = 120;
      this.nodes = [];
      this.tail = null;
      this.wet.gain.value = 0;
    }

    setBpm(bpm) {
      this.bpm = bpm > 0 ? bpm : 120;
      this.update();
    }

    setDivision(d) {
      this.division = d;
      this.update();
    }

    setType(type) {
      this.type = TYPES.includes(type) ? type : 'NONE';
      this.rebuild();
    }

    setAmount(v) {
      this.amount = U.clamp(v, 0, 1);
      this.update();
    }

    dispose() {
      this.nodes.forEach((n) => {
        try {
          if (n.stop) n.stop();
        } catch (err) {}
        try {
          n.disconnect();
        } catch (err) {}
      });
      this.nodes = [];
      this.tail = null;
      try {
        this.wetIn.disconnect();
      } catch (err) {}
    }

    rebuild() {
      this.dispose();
      const ctx = this.ctx;
      const make = (node) => {
        this.nodes.push(node);
        return node;
      };
      let build = null;

      switch (this.type) {
        case 'DELAY': {
          const delay = make(ctx.createDelay(2));
          const fb = make(ctx.createGain());
          const damp = make(ctx.createBiquadFilter());
          damp.type = 'lowpass';
          damp.frequency.value = 4200;
          fb.gain.value = 0.4;
          this.wetIn.connect(delay);
          delay.connect(damp);
          damp.connect(fb);
          fb.connect(delay);
          build = damp;
          this.delay = delay;
          this.delayFb = fb;
          break;
        }
        case 'REVERB': {
          const conv = make(ctx.createConvolver());
          conv.buffer = this.makeImpulse(2.6, 2.4);
          const pre = make(ctx.createBiquadFilter());
          pre.type = 'highpass';
          pre.frequency.value = 180;
          this.wetIn.connect(pre);
          pre.connect(conv);
          build = conv;
          break;
        }
        case 'FLANGER': {
          const delay = make(ctx.createDelay(0.1));
          delay.delayTime.value = 0.008;
          const fb = make(ctx.createGain());
          fb.gain.value = 0.55;
          const lfo = make(ctx.createOscillator());
          lfo.type = 'sine';
          lfo.frequency.value = 0.25;
          const depth = make(ctx.createGain());
          depth.gain.value = 0.006;
          lfo.connect(depth);
          depth.connect(delay.delayTime);
          lfo.start();
          this.wetIn.connect(delay);
          delay.connect(fb);
          fb.connect(delay);
          build = delay;
          this.flDelay = delay;
          this.flDepth = depth;
          break;
        }
        case 'PHASER': {
          const lfo = make(ctx.createOscillator());
          lfo.type = 'triangle';
          lfo.frequency.value = 0.35;
          const depth = make(ctx.createGain());
          depth.gain.value = 900;
          lfo.connect(depth);
          lfo.start();
          let node = this.wetIn;
          const filters = [];
          for (let i = 0; i < 4; i++) {
            const ap = make(ctx.createBiquadFilter());
            ap.type = 'allpass';
            ap.frequency.value = 500 + i * 220;
            ap.Q.value = 1.2;
            depth.connect(ap.frequency);
            node.connect(ap);
            node = ap;
            filters.push(ap);
          }
          build = node;
          this.phFilters = filters;
          break;
        }
        case 'CRUSH': {
          const shaper = make(ctx.createWaveShaper());
          shaper.curve = this.makeCrushCurve(6);
          const lp = make(ctx.createBiquadFilter());
          lp.type = 'lowpass';
          lp.frequency.value = 9000;
          this.wetIn.connect(shaper);
          shaper.connect(lp);
          build = lp;
          this.crushShaper = shaper;
          break;
        }
        case 'STUTTER': {
          const delay = make(ctx.createDelay(1));
          const fb = make(ctx.createGain());
          fb.gain.value = 0.82;
          const gate = make(ctx.createGain());
          gate.gain.value = 1;
          this.wetIn.connect(delay);
          delay.connect(gate);
          gate.connect(fb);
          fb.connect(delay);
          build = gate;
          this.stDelay = delay;
          this.stFb = fb;
          break;
        }
        default:
          build = this.wetIn;
          break;
      }

      if (build && build !== this.wetIn) build.connect(this.wet);
      else this.wetIn.connect(this.wet);
      this.update();
    }

    makeImpulse(seconds, decay) {
      const ctx = this.ctx;
      const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < len; i++) {
          const t = i / len;
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (1 - Math.exp(-t * 120));
        }
      }
      return buf;
    }

    makeCrushCurve(bits) {
      const steps = Math.max(2, Math.pow(2, bits));
      const n = 2048;
      const curve = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = Math.round(x * steps) / steps;
      }
      return curve;
    }

    update() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const amt = this.amount;
      const beat = 60 / this.bpm;
      const active = this.type !== 'NONE' && amt > 0.001;

      this.dry.gain.setTargetAtTime(this.type === 'CRUSH' || this.type === 'STUTTER' ? 1 - amt * 0.9 : 1, t, 0.02);
      this.wet.gain.setTargetAtTime(active ? amt * 0.9 : 0, t, 0.02);

      if (this.type === 'DELAY' && this.delay) {
        this.delay.delayTime.setTargetAtTime(Math.max(0.02, beat * this.division), t, 0.05);
        this.delayFb.gain.setTargetAtTime(0.2 + amt * 0.62, t, 0.05);
      }
      if (this.type === 'FLANGER' && this.flDelay) {
        this.flDelay.delayTime.setTargetAtTime(0.002 + amt * 0.01, t, 0.05);
        this.flDepth.gain.setTargetAtTime(0.0015 + amt * 0.008, t, 0.05);
      }
      if (this.type === 'PHASER' && this.phFilters) {
        this.phFilters.forEach((f, i) => {
          f.frequency.setTargetAtTime(260 + i * 320 + amt * 2600, t, 0.08);
        });
      }
      if (this.type === 'CRUSH' && this.crushShaper) {
        this.crushShaper.curve = this.makeCrushCurve(1 + (1 - amt) * 9);
      }
      if (this.type === 'STUTTER' && this.stDelay) {
        this.stDelay.delayTime.setTargetAtTime(Math.max(0.02, beat * this.division), t, 0.05);
        this.stFb.gain.setTargetAtTime(0.55 + amt * 0.4, t, 0.05);
      }
    }
  }

  FXUnit.TYPES = TYPES;
  DJ.FXUnit = FXUnit;
})();
