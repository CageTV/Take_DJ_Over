// Headless check of the tempo / beat-grid analysis on synthetic click tracks.
// Run from anywhere:  node tools/bpm-check.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const src = (p) => readFileSync(join(here, '..', p), 'utf8');

const ctx = vm.createContext({
  window: {},
  document: { visibilityState: 'visible' },
  MessageChannel,
  setTimeout,
  clearTimeout,
  console,
  Math,
  Promise,
  queueMicrotask,
});
vm.runInContext(src('js/util.js'), ctx);
vm.runInContext(src('js/bpm.js'), ctx);

const DJ = ctx.window.DJ;
const sr = 44100;

function clickTrack(bpm, offset, seconds) {
  const n = sr * seconds;
  const data = new Float32Array(n);
  const period = 60 / bpm;
  for (let t = offset; t < seconds; t += period) {
    const s = Math.floor(t * sr);
    for (let i = 0; i < 2600 && s + i < n; i++) {
      data[s + i] += Math.sin((2 * Math.PI * 90 * i) / sr) * Math.exp(-i / 500) * 0.85;
    }
  }
  for (let i = 0; i < n; i++) data[i] += (Math.random() * 2 - 1) * 0.002;
  return {
    sampleRate: sr,
    length: n,
    duration: seconds,
    numberOfChannels: 1,
    getChannelData: () => data,
  };
}

const cases = [
  { bpm: 128, offset: 0.25 },
  { bpm: 124, offset: 0 },
  { bpm: 174, offset: 0.4 },
  { bpm: 100, offset: 0.12 },
];

let failures = 0;
for (const c of cases) {
  const buffer = clickTrack(c.bpm, c.offset, 22);
  const res = await DJ.analyse(buffer, null);
  const bpmOk = Math.abs(res.bpm - c.bpm) < 0.6;
  const phase = ((c.offset % (60 / c.bpm)) + 60 / c.bpm) % (60 / c.bpm);
  const gotPhase = ((res.firstBeat % (60 / c.bpm)) + 60 / c.bpm) % (60 / c.bpm);
  const diff = Math.min(Math.abs(gotPhase - phase), (60 / c.bpm) - Math.abs(gotPhase - phase));
  const beatOk = diff < 0.04;
  if (!bpmOk || !beatOk) failures++;
  console.log(
    `${c.bpm} BPM @ ${c.offset}s -> detected ${res.bpm.toFixed(2)} BPM, firstBeat ${res.firstBeat.toFixed(3)}s, ` +
      `confidence ${res.confidence.toFixed(2)}, peaks ${res.peaks.count} :: bpm ${bpmOk ? 'PASS' : 'FAIL'}, ` +
      `grid ${beatOk ? 'PASS' : 'FAIL'}`
  );
}

console.log(failures === 0 ? 'ALL ANALYSIS CHECKS PASSED' : failures + ' CHECK(S) FAILED');
process.exit(failures === 0 ? 0 : 1);
