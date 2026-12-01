/* Tempo / beat-grid / waveform analysis. Runs on the main thread in yielding chunks. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  // Yield a macrotask without timer clamping (hidden tabs clamp setTimeout to ~1 s).
  const channel = new MessageChannel();
  const pending = [];
  channel.port1.onmessage = () => {
    const resume = pending.shift();
    if (resume) resume();
  };
  const tick = () =>
    new Promise((resolve) => {
      pending.push(resolve);
      channel.port2.postMessage(0);
    });

  function detectTempo(env, fps) {
    const n = env.length;
    if (n < fps * 4) return { bpm: 0, firstBeat: 0, confidence: 0 };

    // onset strength normalisation
    let max = 0;
    for (let i = 0; i < n; i++) if (env[i] > max) max = env[i];
    if (max <= 0) return { bpm: 0, firstBeat: 0, confidence: 0 };
    for (let i = 0; i < n; i++) env[i] = env[i] / max;

    const lagMin = Math.max(2, Math.floor((60 / 200) * fps));
    const lagMax = Math.min(n - 2, Math.ceil((60 / 55) * fps));
    const scores = new Float32Array(lagMax + 2);

    for (let lag = lagMin; lag <= lagMax; lag++) {
      let s = 0;
      let c = 0;
      for (let i = 0; i + lag < n; i++) {
        s += env[i] * env[i + lag];
        c++;
      }
      scores[lag] = c ? s / c : 0;
    }

    // log-normal tempo prior around 120 BPM keeps octave errors in check
    let bestLag = lagMin;
    let best = -1;
    for (let lag = lagMin; lag <= lagMax; lag++) {
      const bpm = (60 * fps) / lag;
      const oct = Math.log2(bpm / 120);
      const prior = Math.exp(-0.5 * Math.pow(oct / 0.85, 2));
      const v = scores[lag] * prior;
      if (v > best) {
        best = v;
        bestLag = lag;
      }
    }

    // parabolic refinement of the autocorrelation peak
    let period = bestLag;
    if (bestLag > lagMin && bestLag < lagMax) {
      const a = scores[bestLag - 1];
      const b = scores[bestLag];
      const c = scores[bestLag + 1];
      const denom = a - 2 * b + c;
      if (Math.abs(denom) > 1e-9) period = bestLag + (0.5 * (a - c)) / denom;
    }

    // octave guard: a click every beat also correlates at twice the period, so if the
    // half-lag correlates just as well the real tempo is the faster one
    const scoreAt = (lag) => {
      if (lag < lagMin || lag > lagMax) return 0;
      const i = Math.floor(lag);
      const f = lag - i;
      const a = scores[i] || 0;
      const b = scores[i + 1] || 0;
      return a + (b - a) * f;
    };
    const sMain = scoreAt(period);
    const sHalf = scoreAt(period / 2);
    if (period / 2 >= lagMin && sMain > 0 && sHalf >= sMain * 0.88 && (60 * fps) / (period / 2) <= 200) {
      period = period / 2;
    }

    // comb-filter refinement over fine period steps
    const envAt = (x) => {
      if (x < 0 || x >= n - 1) return 0;
      const i = Math.floor(x);
      const f = x - i;
      return env[i] * (1 - f) + env[i + 1] * f;
    };

    const phaseScore = (P) => {
      let bestPhase = 0;
      let bestScore = -1;
      const steps = 32;
      for (let s = 0; s < steps; s++) {
        const ph = (s * P) / steps;
        let sum = 0;
        let hits = 0;
        for (let x = ph; x < n - 1; x += P) {
          sum += envAt(x);
          hits++;
        }
        if (hits > 2) {
          const sc = sum / hits;
          if (sc > bestScore) {
            bestScore = sc;
            bestPhase = ph;
          }
        }
      }
      return { score: bestScore, phase: bestPhase };
    };

    let bestP = period;
    let bestComb = -1;
    let bestPhase = 0;
    for (let k = -20; k <= 20; k++) {
      const P = period * (1 + k * 0.0008);
      const r = phaseScore(P);
      if (r.score > bestComb) {
        bestComb = r.score;
        bestP = P;
        bestPhase = r.phase;
      }
    }

    let bpm = (60 * fps) / bestP;
    // fold extreme detections into a usable range
    while (bpm > 200) bpm *= 0.5;
    while (bpm > 0 && bpm < 70) bpm *= 2;

    const meanScore = scores.reduce((a, b) => a + b, 0) / Math.max(1, lagMax - lagMin + 1);
    const confidence = meanScore > 0 ? U.clamp(bestComb / (meanScore * 4), 0, 1) : 0;

    return { bpm, firstBeat: bestPhase / fps, confidence };
  }

  async function analyse(buffer, onProgress) {
    const fs = buffer.sampleRate;
    const n = buffer.length;
    const L = buffer.getChannelData(0);
    const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;

    const N = 1400;
    const per = n / N;
    const mins = new Float32Array(N);
    const maxs = new Float32Array(N);
    const low = new Float32Array(N);
    const mid = new Float32Array(N);
    const high = new Float32Array(N);

    const aLow = 1 - Math.exp((-2 * Math.PI * 180) / fs);
    const aHigh = 1 - Math.exp((-2 * Math.PI * 2200) / fs);
    let lowSt = 0;
    let highSt = 0;
    let bi = 0;
    let mn = 0;
    let mx = 0;
    let sl = 0;
    let sm = 0;
    let sh = 0;
    let cnt = 0;
    let boundary = per;

    for (let i = 0; i < n; i++) {
      const x = (L[i] + R[i]) * 0.5;
      if (x < mn) mn = x;
      if (x > mx) mx = x;
      lowSt += (x - lowSt) * aLow;
      highSt += (x - highSt) * aHigh;
      const lv = lowSt;
      const hv = x - highSt;
      const mv = x - lv - hv;
      sl += lv * lv;
      sm += mv * mv;
      sh += hv * hv;
      cnt++;
      if (i + 1 >= boundary) {
        mins[bi] = mn;
        maxs[bi] = mx;
        const inv = 1 / Math.max(1, cnt);
        low[bi] = Math.sqrt(sl * inv);
        mid[bi] = Math.sqrt(sm * inv);
        high[bi] = Math.sqrt(sh * inv);
        bi++;
        mn = 0;
        mx = 0;
        sl = sm = sh = 0;
        cnt = 0;
        boundary = (bi + 1) * per;
        if (bi % 240 === 0) {
          if (onProgress) onProgress((bi / N) * 0.6);
          await tick();
        }
      }
    }
    if (bi < N) {
      mins[bi] = mn;
      maxs[bi] = mx;
      const inv = 1 / Math.max(1, cnt);
      low[bi] = Math.sqrt(sl * inv);
      mid[bi] = Math.sqrt(sm * inv);
      high[bi] = Math.sqrt(sh * inv);
      bi++;
    }

    let peak = 0.0001;
    for (let i = 0; i < N; i++) {
      const a = Math.abs(mins[i]);
      const b = Math.abs(maxs[i]);
      if (a > peak) peak = a;
      if (b > peak) peak = b;
      if (low[i] > peak) peak = low[i];
      if (mid[i] > peak) peak = mid[i];
      if (high[i] > peak) peak = high[i];
    }
    const norm = 1 / peak;
    for (let i = 0; i < N; i++) {
      mins[i] *= norm;
      maxs[i] *= norm;
      low[i] *= norm;
      mid[i] *= norm;
      high[i] *= norm;
    }

    // onset envelope
    const hop = Math.max(64, Math.round(fs / 86));
    const frames = Math.floor(n / hop);
    const env = new Float32Array(frames);
    let prev = 0;
    for (let f = 0; f < frames; f++) {
      const start = f * hop;
      let e = 0;
      for (let i = 0; i < hop; i++) {
        const x = (L[start + i] + R[start + i]) * 0.5;
        e += x * x;
      }
      e = Math.sqrt(e / hop);
      env[f] = Math.max(0, e - prev);
      prev = e;
      if (f % 5000 === 0) {
        if (onProgress) onProgress(0.6 + (f / frames) * 0.3);
        await tick();
      }
    }
    // 3-tap smoothing
    const sm2 = new Float32Array(frames);
    for (let i = 1; i < frames - 1; i++) sm2[i] = (env[i - 1] + env[i] * 2 + env[i + 1]) / 4;
    sm2[0] = env[0];
    sm2[frames - 1] = env[frames - 1];

    if (onProgress) onProgress(0.95);
    await tick();
    const tempo = detectTempo(sm2, fs / hop);

    return {
      peaks: { count: N, min: mins, max: maxs, low, mid, high },
      bpm: tempo.bpm,
      firstBeat: tempo.firstBeat,
      confidence: tempo.confidence,
      cue: 0,
    };
  }

  DJ.analyse = analyse;
  DJ.detectTempo = detectTempo;
})();
