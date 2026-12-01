// Headless check of the Web MIDI layer: preset, learn, CC scaling and LED feedback.
// Run from anywhere:  node tools/midi-check.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = (p) => readFileSync(join(here, '..', p), 'utf8');
import vm from 'node:vm';

const store = new Map();
const sent = [];
const fakeEl = { classList: { add() {}, remove() {} } };

function dev(id, name) {
  return { id, name, onmidimessage: null };
}

const access = {
  inputs: new Map([['in-1', dev('in-1', 'Test Controller')]]),
  outputs: new Map([
    [
      'out-1',
      Object.assign(dev('out-1', 'Test Controller'), {
        send: (msg) => sent.push(msg),
      }),
    ],
  ]),
  onstatechange: null,
};

const ctx = vm.createContext({
  window: {},
  document: { visibilityState: 'visible', getElementById: () => null, querySelector: () => null },
  navigator: { requestMIDIAccess: async () => access },
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
  },
  performance: { now: () => Date.now() },
  setTimeout,
  clearTimeout,
  console,
});

vm.runInContext(src('js/util.js'), ctx);
vm.runInContext(src('js/midi.js'), ctx);

const DJ = ctx.window.DJ;
let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail === undefined ? '' : '  -> ' + detail));
}

const fired = [];
const app = {
  midiTargets: {
    'deck:A:hotcue:0': (v) => fired.push(['hotcue0', v]),
    'app:crossfader': (v) => fired.push(['crossfader', v]),
    'app:master': (v) => fired.push(['master', v]),
  },
  onMidiChange() {},
};

const midi = new DJ.MIDI(app);

const connected = await midi.ensureAccess();
check('access granted', connected === true, midi.status);
check('status reports ready', midi.status === 'ready', midi.statusText());
check('one input discovered', midi.inputs.length === 1, midi.inputs[0] && midi.inputs[0].name);

// nothing bound yet
midi.handle({ data: [0x90, 36, 127] }, midi.inputs[0]);
check('unbound note does nothing', fired.length === 0, JSON.stringify(fired));

// preset
midi.applyDefaults();
const presetSize = Object.keys(midi.map).length;
check('preset installed', presetSize === 22, presetSize + ' bindings');

midi.handle({ data: [0x90, 36, 127] }, midi.inputs[0]);
check('note 36 fires deck A cue 1', fired.length === 1 && fired[0][0] === 'hotcue0' && fired[0][1] === 1, JSON.stringify(fired[0]));

midi.handle({ data: [0x80, 36, 0] }, midi.inputs[0]);
check('note-off releases without triggering', fired.length === 2 && fired[1][1] === 0, JSON.stringify(fired[1]));

midi.handle({ data: [0xb0, 7, 64] }, midi.inputs[0]);
const cc = fired[fired.length - 1];
check('CC 7 drives the crossfader (64/127)', cc[0] === 'crossfader' && Math.abs(cc[1] - 64 / 127) < 1e-9, JSON.stringify(cc));

// learn
midi.learn(fakeEl, 'app:master');
check('learn arms a target', !!midi.learnTarget, midi.learnTarget && midi.learnTarget.action);
const before = fired.length;
midi.handle({ data: [0xb0, 11, 100] }, midi.inputs[0]);
check('learn binds without firing', midi.map['cc:11'] === 'app:master' && fired.length === before, midi.map['cc:11']);
midi.handle({ data: [0xb0, 11, 20] }, midi.inputs[0]);
const learned = fired[fired.length - 1];
check('bound CC fires after learn', learned[0] === 'master' && Math.abs(learned[1] - 20 / 127) < 1e-9, JSON.stringify(learned));

// persistence
check('mapping persisted', (store.get('neondeck:midiMap') || '').includes('cc:11'), store.get('neondeck:midiMap'));

// unbind
midi.unbind('cc:11');
check('unbind removes the mapping', midi.map['cc:11'] === undefined);

// LED feedback
midi.feedback = true;
sent.length = 0;
midi.feedbackFor('deck:A:hotcue:0');
await new Promise((r) => setTimeout(r, 160));
const on = sent.find((m) => m[0] === 0x90 && m[1] === 36 && m[2] === 127);
const off = sent.find((m) => (m[0] === 0x80 || (m[0] === 0x90 && m[2] === 0)) && m[1] === 36);
check('LED note-on sent to output', !!on, JSON.stringify(sent));
check('LED note-off sent to output', !!off, JSON.stringify(sent));

// unsupported browser
const ctx2 = vm.createContext({
  window: {},
  document: { getElementById: () => null },
  navigator: {},
  localStorage: { getItem: () => null, setItem: () => {} },
  performance: { now: () => Date.now() },
  setTimeout,
  console,
});
vm.runInContext(src('js/util.js'), ctx2);
vm.runInContext(src('js/midi.js'), ctx2);
const fallback = new ctx2.window.DJ.MIDI({ midiTargets: {}, onMidiChange() {} });
const ok2 = await fallback.ensureAccess();
check('unsupported browser degrades gracefully', ok2 === false && fallback.status === 'unsupported', fallback.statusText());

console.log(failures === 0 ? 'ALL MIDI CHECKS PASSED' : failures + ' CHECK(S) FAILED');
process.exit(failures === 0 ? 0 : 1);
