// AI stem separation for Take DJ Over: instrumental + vocals from one track.
//
// Model: UVR MDX-Net "Inst HQ 3" (ONNX), run with onnxruntime-node. On Windows it
// tries DirectML (the graphics card) first and falls back to the CPU.
//
//   node stems.mjs <in.f32> <out.wav> <model.onnx> [--threads N] [--no-gpu]
//
// in.f32   raw little-endian float32, interleaved stereo, 44100 Hz (ffmpeg makes it)
// out.wav  4-channel 16-bit WAV, 44100 Hz: 1-2 instrumental, 3-4 vocals.
//          Vocals are the mix minus the instrumental, so 1-2 plus 3-4 is the track.
// stdout   "PROGRESS <0..1>" lines, then "DONE <provider> <seconds>" or "FAIL <why>".
//
// The spectrogram layout follows the MDX-Net reference code: torch.stft with
// n_fft 6144, hop 1024, a periodic Hann window, centre padding (reflect), bins
// 0..3071 of each channel, packed as [L re, L im, R re, R im] x 3072 x 256.
import { readFileSync, writeFileSync, openSync, writeSync, closeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const say = (s) => process.stdout.write(s + '\n');
const args = process.argv.slice(2);
const [inPath, outPath, modelPath] = args;
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
if (args[0] === '--selftest') {
  setImmediate(selftest);
} else if (!inPath || !outPath || !modelPath) {
  say('FAIL usage: stems.mjs in.f32 out.wav model.onnx');
  process.exit(2);
}

// onnxruntime-node is shipped beside the app (vendor/node_modules), not installed.
const here = dirname(fileURLToPath(import.meta.url));
let ort = null;
function loadOrt() {
  for (const base of [join(here, '..', 'vendor', 'node_modules'), join(here, 'node_modules'), here]) {
    try {
      return createRequire(join(base, 'x.js'))('onnxruntime-node');
    } catch (e) {}
  }
  throw new Error('onnxruntime-node is missing (vendor/node_modules)');
}

const N_FFT = 6144;
const HOP = 1024;
const DIM_F = 3072;
const DIM_T = 256;
const TRIM = N_FFT / 2;
const CHUNK = HOP * (DIM_T - 1); // 261120 samples
const GEN = CHUNK - 2 * TRIM; // 254976 new samples per chunk
const BINS = N_FFT / 2 + 1; // 3073

/* ------------------------------------------------------------------ FFT */
// 6144 = 3 x 2048: three radix-2 FFTs of 2048 joined by one radix-3 step.
const M = 2048;
const LOGM = 11;
const rev = new Uint16Array(M);
for (let i = 0; i < M; i++) {
  let r = 0;
  for (let b = 0; b < LOGM; b++) r |= ((i >> b) & 1) << (LOGM - 1 - b);
  rev[i] = r;
}
const twM = { re: new Float64Array(M / 2), im: new Float64Array(M / 2) };
for (let i = 0; i < M / 2; i++) {
  twM.re[i] = Math.cos((-2 * Math.PI * i) / M);
  twM.im[i] = Math.sin((-2 * Math.PI * i) / M);
}
const twN = { re: new Float64Array(N_FFT), im: new Float64Array(N_FFT) };
for (let i = 0; i < N_FFT; i++) {
  twN.re[i] = Math.cos((-2 * Math.PI * i) / N_FFT);
  twN.im[i] = Math.sin((-2 * Math.PI * i) / N_FFT);
}

function fft2048(re, im) {
  for (let i = 0; i < M; i++) {
    const j = rev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let size = 2; size <= M; size <<= 1) {
    const half = size >> 1;
    const step = M / size;
    for (let s = 0; s < M; s += size) {
      for (let k = 0; k < half; k++) {
        const wr = twM.re[k * step];
        const wi = twM.im[k * step];
        const a = s + k;
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

const sub = [0, 1, 2].map(() => ({ re: new Float64Array(M), im: new Float64Array(M) }));
// Forward complex FFT of length 6144; writes bins 0..nOut-1 into outRe/outIm.
function fft6144(inRe, inIm, outRe, outIm, nOut) {
  for (let r = 0; r < 3; r++) {
    const s = sub[r];
    for (let m = 0; m < M; m++) {
      s.re[m] = inRe[3 * m + r];
      s.im[m] = inIm ? inIm[3 * m + r] : 0;
    }
    fft2048(s.re, s.im);
  }
  for (let k = 0; k < nOut; k++) {
    const km = k & (M - 1);
    let accR = sub[0].re[km];
    let accI = sub[0].im[km];
    for (let r = 1; r < 3; r++) {
      const t = (r * k) % N_FFT;
      const wr = twN.re[t];
      const wi = twN.im[t];
      const yr = sub[r].re[km];
      const yi = sub[r].im[km];
      accR += yr * wr - yi * wi;
      accI += yr * wi + yi * wr;
    }
    outRe[k] = accR;
    outIm[k] = accI;
  }
}

const win = new Float64Array(N_FFT);
for (let i = 0; i < N_FFT; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT); // periodic Hann

/* ------------------------------------------------------- STFT / iSTFT */
const frRe = new Float64Array(N_FFT);
const spRe = new Float64Array(N_FFT);
const spIm = new Float64Array(N_FFT);

// x: Float32Array of CHUNK samples (one channel). Writes re/im planes into
// dst (Float32Array 4*DIM_F*DIM_T) at plane offsets pRe/pIm.
function stftInto(x, dst, pRe, pIm) {
  const L = x.length;
  const pad = N_FFT / 2;
  const at = (i) => {
    // reflect padding, like torch.stft(center=True)
    let j = i - pad;
    if (j < 0) j = -j;
    if (j >= L) j = 2 * (L - 1) - j;
    return x[j];
  };
  for (let t = 0; t < DIM_T; t++) {
    const start = t * HOP;
    for (let i = 0; i < N_FFT; i++) frRe[i] = at(start + i) * win[i];
    fft6144(frRe, null, spRe, spIm, DIM_F);
    for (let f = 0; f < DIM_F; f++) {
      dst[pRe + f * DIM_T + t] = spRe[f];
      dst[pIm + f * DIM_T + t] = spIm[f];
    }
  }
}

const fullRe = new Float64Array(N_FFT);
const fullIm = new Float64Array(N_FFT);
const tdRe = new Float64Array(N_FFT);
const tdIm = new Float64Array(N_FFT);
const olaNorm = (() => {
  // window-squared overlap envelope for a CHUNK-long output, centre-trimmed
  const total = N_FFT + HOP * (DIM_T - 1);
  const env = new Float64Array(total);
  for (let t = 0; t < DIM_T; t++) for (let i = 0; i < N_FFT; i++) env[t * HOP + i] += win[i] * win[i];
  return env;
})();

// spectrum planes (DIM_F bins, rest zero) -> CHUNK samples
function istftFrom(src, pRe, pIm, out) {
  const total = N_FFT + HOP * (DIM_T - 1);
  const acc = new Float64Array(total);
  for (let t = 0; t < DIM_T; t++) {
    fullRe.fill(0);
    fullIm.fill(0);
    for (let f = 0; f < DIM_F; f++) {
      fullRe[f] = src[pRe + f * DIM_T + t];
      fullIm[f] = src[pIm + f * DIM_T + t];
    }
    // Hermitian mirror; bin 3072 (Nyquist) stays 0 as in the model's padding
    for (let f = 1; f < BINS - 1; f++) {
      fullRe[N_FFT - f] = fullRe[f];
      fullIm[N_FFT - f] = -fullIm[f];
    }
    // inverse = conj(FFT(conj(X))) / N
    for (let i = 0; i < N_FFT; i++) fullIm[i] = -fullIm[i];
    fft6144(fullRe, fullIm, tdRe, tdIm, N_FFT);
    const start = t * HOP;
    for (let i = 0; i < N_FFT; i++) acc[start + i] += (tdRe[i] / N_FFT) * win[i];
  }
  const pad = N_FFT / 2;
  for (let i = 0; i < out.length; i++) {
    const e = olaNorm[i + pad];
    out[i] = e > 1e-11 ? acc[i + pad] / e : 0;
  }
}

/* --------------------------------------------------------------- main */
async function main() {
  const t0 = Date.now();
  ort = loadOrt();
  const raw = readFileSync(inPath);
  const inter = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  const n = Math.floor(inter.length / 2);
  if (n < 4410) throw new Error('track too short');
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = inter[2 * i];
    R[i] = inter[2 * i + 1];
  }

  const threads = Number(opt('--threads', 0)) || Math.max(1, os.cpus().length - 2);
  const base = { intraOpNumThreads: threads, interOpNumThreads: 1, graphOptimizationLevel: 'all' };
  let session = null;
  let provider = 'cpu';
  if (process.platform === 'win32' && !args.includes('--no-gpu')) {
    try {
      session = await ort.InferenceSession.create(modelPath, Object.assign({ executionProviders: ['dml'] }, base));
      provider = 'directml';
    } catch (e) {
      session = null;
    }
  }
  if (!session) session = await ort.InferenceSession.create(modelPath, Object.assign({ executionProviders: ['cpu'] }, base));

  const padEnd = GEN - (n % GEN);
  const total = TRIM + n + padEnd + TRIM;
  const pL = new Float32Array(total);
  const pR = new Float32Array(total);
  pL.set(L, TRIM);
  pR.set(R, TRIM);
  const chunks = (n + padEnd) / GEN;

  const inst = { L: new Float32Array(n), R: new Float32Array(n) };
  const spec = new Float32Array(4 * DIM_F * DIM_T);
  const plane = DIM_F * DIM_T;
  const outL = new Float32Array(CHUNK);
  const outR = new Float32Array(CHUNK);
  for (let c = 0; c < chunks; c++) {
    const s = c * GEN;
    stftInto(pL.subarray(s, s + CHUNK), spec, 0, plane);
    stftInto(pR.subarray(s, s + CHUNK), spec, 2 * plane, 3 * plane);
    const res = await session.run({ input: new ort.Tensor('float32', spec, [1, 4, DIM_F, DIM_T]) });
    const o = res.output.data;
    istftFrom(o, 0, plane, outL);
    istftFrom(o, 2 * plane, 3 * plane, outR);
    // keep the middle GEN samples of the chunk
    for (let i = 0; i < GEN; i++) {
      const at = s + i;
      if (at >= n) break;
      inst.L[at] = outL[TRIM + i];
      inst.R[at] = outR[TRIM + i];
    }
    say('PROGRESS ' + ((c + 1) / chunks).toFixed(3));
  }

  // 4-channel 16-bit WAV: instrumental, then vocals = mix - instrumental
  const ch = 4;
  const bytes = n * ch * 2;
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + bytes, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(ch, 22);
  head.writeUInt32LE(44100, 24);
  head.writeUInt32LE(44100 * ch * 2, 28);
  head.writeUInt16LE(ch * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(bytes, 40);
  const fd = openSync(outPath, 'w');
  writeSync(fd, head);
  const BLOCK = 65536;
  const buf = Buffer.alloc(BLOCK * ch * 2);
  const q = (v) => {
    v = Math.round(v * 32767);
    return v > 32767 ? 32767 : v < -32768 ? -32768 : v;
  };
  for (let s = 0; s < n; s += BLOCK) {
    const e = Math.min(n, s + BLOCK);
    let o = 0;
    for (let i = s; i < e; i++) {
      const il = inst.L[i];
      const ir = inst.R[i];
      buf.writeInt16LE(q(il), o); o += 2;
      buf.writeInt16LE(q(ir), o); o += 2;
      buf.writeInt16LE(q(L[i] - il), o); o += 2;
      buf.writeInt16LE(q(R[i] - ir), o); o += 2;
    }
    writeSync(fd, buf, 0, o);
  }
  closeSync(fd);
  say('DONE ' + provider + ' ' + ((Date.now() - t0) / 1000).toFixed(1));
}

function selftest() {
  // FFT vs a direct DFT at a few bins
  const x = new Float64Array(N_FFT);
  for (let i = 0; i < N_FFT; i++) x[i] = Math.sin(i * 0.37) + 0.3 * Math.cos(i * 1.91) + (i % 7) * 0.01;
  const oR = new Float64Array(N_FFT), oI = new Float64Array(N_FFT);
  fft6144(x, null, oR, oI, N_FFT);
  let err = 0;
  for (const k of [0, 1, 5, 1000, 2047, 2048, 3071, 4000, 6143]) {
    let r = 0, im = 0;
    for (let i = 0; i < N_FFT; i++) { r += x[i] * Math.cos(-2 * Math.PI * k * i / N_FFT); im += x[i] * Math.sin(-2 * Math.PI * k * i / N_FFT); }
    err = Math.max(err, Math.abs(r - oR[k]), Math.abs(im - oI[k]));
  }
  say('fft max error ' + err.toExponential(2));
  // STFT -> iSTFT round trip (band-limited signal: bins above 3071 are dropped)
  const sig = new Float32Array(CHUNK);
  for (let i = 0; i < CHUNK; i++) sig[i] = 0.5 * Math.sin(i * 2 * Math.PI * 440 / 44100) + 0.2 * Math.sin(i * 2 * Math.PI * 5000 / 44100);
  const sp = new Float32Array(4 * DIM_F * DIM_T);
  stftInto(sig, sp, 0, DIM_F * DIM_T);
  const back = new Float32Array(CHUNK);
  istftFrom(sp, 0, DIM_F * DIM_T, back);
  let e2 = 0;
  for (let i = TRIM; i < CHUNK - TRIM; i++) e2 = Math.max(e2, Math.abs(back[i] - sig[i]));
  say('round trip max error ' + e2.toExponential(2));
}

if (args[0] !== '--selftest') main().catch((e) => {
  say('FAIL ' + String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 200));
  process.exit(1);
});
