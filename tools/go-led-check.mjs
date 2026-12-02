// Mixtrack Go lights: wake-up SysEx, all dark at start, then lights follow the console state.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..');
const sent = [];
const dev = (id, name) => ({ id, name, onmidimessage: null });
const access = { inputs: new Map([['i', dev('i', 'Numark MixTrack Go')]]),
  outputs: new Map([['o', Object.assign(dev('o', 'Numark MixTrack Go'), { send: (m) => sent.push(m) })]]), onstatechange: null };
let asked = null;
const store = {};
const ctx = vm.createContext({ window: {}, console, setTimeout, clearTimeout, fetch: async () => ({}),
  document: { visibilityState: 'visible', getElementById: () => null, querySelector: () => null },
  navigator: { requestMIDIAccess: async (o) => { asked = o; return access; } },
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } } });
ctx.window = ctx; ctx.DJ = {}; ctx.window.DJ = ctx.DJ;
for (const f of ['js/util.js', 'js/mixxmap.js', 'js/midi.js']) vm.runInContext(readFileSync(root + '/' + f, 'utf8'), ctx, { filename: f });
const deck = (id) => ({ id, buffer: null, playing: false, cueOn: false, stemMode: 'off', hotcues: new Array(8).fill(null), padMode: 'hotcue', bpm: 0, effectiveBpm: 0, loop: { active: false } });
const app = { decks: { A: deck('A'), B: deck('B') }, midiTargets: {}, onMidiChange() {}, fadeFxOn: false };
const midi = new ctx.DJ.MIDI(app);
await midi.ensureAccess();
const has = (m) => sent.some((x) => x.length === m.length && x.every((v, i) => v === m[i]));
let fail = 0; const check = (n, ok) => { console.log((ok ? 'PASS  ' : 'FAIL  ') + n); if (!ok) fail++; };
check('asked for sysex', asked && asked.sysex === true);
check('identity request sent', has([0xf0, 0x7e, 0x00, 0x06, 0x01, 0xf7]));
check('play A dark at start', has([0x90, 0, 0]));
sent.length = 0;
app.decks.A.buffer = {}; app.decks.A.playing = true; app.decks.B.cueOn = true; app.decks.A.hotcues[1] = 12.5;
midi.updateLeds();
check('PLAY A lit (ch1 note 0)', has([0x90, 0, 127]));
check('PFL B lit (ch2 note 27)', has([0x91, 27, 127]));
check('pad 2 A lit (ch5 note 21)', has([0x94, 21, 127]));
check('LOAD A lit (ch16 note 2)', has([0x9f, 2, 127]));
const n = sent.length; midi.updateLeds();
check('nothing re-sent when nothing changed', sent.length === n);
app.decks.A.playing = false; midi.updateLeds();
check('PLAY A out, CUE A lit when paused', has([0x90, 0, 0]) && has([0x90, 1, 127]));
console.log(fail ? fail + ' FAILED' : 'ALL GO LIGHT CHECKS PASSED');
