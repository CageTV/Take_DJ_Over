/* Two synthesised demo tracks, rendered offline so the UI never blocks. */
(function () {
  'use strict';
  const DJ = window.DJ;

  function noiseBuffer(ctx, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  async function makeTrack(liveCtx, variant) {
    const bpm = variant === 'B' ? 126 : 124;
    const bars = 16;
    const beat = 60 / bpm;
    const barLen = beat * 4;
    const duration = bars * barLen + 1.2;
    const sr = liveCtx.sampleRate;
    const off = new OfflineAudioContext(2, Math.ceil(duration * sr), sr);

    const master = off.createGain();
    master.gain.value = 0.82;
    const comp = off.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    master.connect(comp);
    comp.connect(off.destination);

    const noise = noiseBuffer(off, 0.6);
    const root = variant === 'B' ? 55 : 49;
    const scale = variant === 'B' ? [0, 2, 3, 7, 10] : [0, 3, 5, 7, 10];
    const hz = (semi) => root * Math.pow(2, semi / 12);

    function kick(t, gain) {
      const o = off.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(44, t + 0.3);
      const g = off.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      o.connect(g);
      g.connect(master);
      o.start(t);
      o.stop(t + 0.5);
    }

    function hat(t, gain, open, pan) {
      const s = off.createBufferSource();
      s.buffer = noise;
      s.playbackRate.value = 1.4;
      const hp = off.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = open ? 5200 : 7500;
      const g = off.createGain();
      const decay = open ? 0.22 : 0.05;
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      const p = off.createStereoPanner();
      p.pan.value = pan || 0;
      s.connect(hp);
      hp.connect(g);
      g.connect(p);
      p.connect(master);
      s.start(t);
      s.stop(t + decay + 0.02);
    }

    function clap(t, gain) {
      const s = off.createBufferSource();
      s.buffer = noise;
      const bp = off.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1600;
      bp.Q.value = 0.9;
      const g = off.createGain();
      g.gain.setValueAtTime(0.0001, t);
      for (let k = 0; k < 3; k++) {
        const at = t + k * 0.012;
        g.gain.exponentialRampToValueAtTime(gain, at + 0.002);
        g.gain.exponentialRampToValueAtTime(gain * 0.25, at + 0.011);
      }
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      s.connect(bp);
      bp.connect(g);
      g.connect(master);
      s.start(t);
      s.stop(t + 0.22);
    }

    function bass(t, dur, freq, gain) {
      const o = off.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      const sub = off.createOscillator();
      sub.type = 'sine';
      sub.frequency.value = freq;
      const lp = off.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + dur);
      lp.Q.value = 6;
      const g = off.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(lp);
      lp.connect(g);
      sub.connect(g);
      g.connect(master);
      o.start(t);
      sub.start(t);
      o.stop(t + dur + 0.02);
      sub.stop(t + dur + 0.02);
    }

    function pad(t, dur, freqs, gain) {
      const lp = off.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1500;
      const g = off.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.5);
      g.gain.setValueAtTime(gain, t + dur - 0.6);
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      lp.connect(g);
      g.connect(master);
      freqs.forEach((f, i) => {
        const o = off.createOscillator();
        o.type = i === 0 ? 'triangle' : 'sawtooth';
        o.frequency.value = f;
        o.detune.value = i === 0 ? 0 : (i === 1 ? 6 : -6);
        const pg = off.createGain();
        pg.gain.value = i === 0 ? 0.6 : 0.22;
        o.connect(pg);
        pg.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.05);
      });
    }

    for (let bar = 0; bar < bars; bar++) {
      const barAt = bar * barLen;
      const chord = [scale[0], scale[2], scale[4]];
      pad(barAt, barLen, chord.map((s) => hz(s + 24)), 0.09);
      if (bar % 4 === 0) pad(barAt, barLen * 4, [hz(scale[1] + 24), hz(scale[3] + 24)], 0.05);

      for (let b = 0; b < 4; b++) {
        const at = barAt + b * beat;
        kick(at, b % 2 === 0 ? 1.0 : 0.82);
        if (b === 1 || b === 3) clap(at, 0.5);
        hat(at + beat / 2, 0.3, b === 3, b % 2 ? 0.18 : -0.18);
        hat(at + beat / 4, 0.11, false, 0.25);
        hat(at + (beat * 3) / 4, 0.11, false, -0.25);

        for (let s = 0; s < 2; s++) {
          const idx = (bar + b * 2 + s) % scale.length;
          const note = scale[idx] + (bar % 8 === 7 && s === 1 ? 12 : 0);
          bass(at + (s * beat) / 2, beat * 0.42, hz(note), 0.42);
        }
      }
    }

    const buffer = await off.startRendering();
    return {
      buffer,
      bpm,
      name: variant === 'B' ? 'Neon Deck — Demo B (126 BPM)' : 'Neon Deck — Demo A (124 BPM)',
    };
  }

  DJ.makeDemoTrack = makeTrack;
})();
