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
    'deck:A:play': (v) => { if (v > 0.5) fired.push(['A:play', v]); },
    'deck:B:play': (v) => { if (v > 0.5) fired.push(['B:play', v]); },
    'deck:A:pitch': (v) => fired.push(['A:pitch', v]),
    'deck:B:pitch': (v) => fired.push(['B:pitch', v]),
    'deck:A:acapella': (v) => { if (v > 0.5) fired.push(['A:acapella', v]); },
    'deck:B:instrumental': (v) => { if (v > 0.5) fired.push(['B:instrumental', v]); },
    'deck:A:jog': (v) => fired.push(['A:jog', v]),
    'app:browse': (v) => fired.push(['browse', v]),
    'app:cuelevel': (v) => fired.push(['cuelevel', v]),
    'app:vinyl': (v) => { if (v > 0.5) fired.push(['vinyl', v]); },
    'app:filterlow': (v) => { if (v > 0.5) fired.push(['filterlow', v]); },
    'app:fadefx': (v) => { if (v > 0.5) fired.push(['fadefx', v]); },
    'deck:A:jogtouch': (v) => fired.push(['A:jogtouch', v]),
    'deck:A:pitchreset': (v) => { if (v > 0.5) fired.push(['A:pitchreset', v]); },
    'deck:B:pitchreset': (v) => { if (v > 0.5) fired.push(['B:pitchreset', v]); },
    'deck:B:jogtouch': (v) => fired.push(['B:jogtouch', v]),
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
check('learn binds without firing', midi.map['ch1:cc:11'] === 'app:master' && fired.length === before, midi.map['ch1:cc:11']);
midi.handle({ data: [0xb0, 11, 20] }, midi.inputs[0]);
const learned = fired[fired.length - 1];
check('bound CC fires after learn', learned[0] === 'master' && Math.abs(learned[1] - 20 / 127) < 1e-9, JSON.stringify(learned));

// persistence
check('mapping persisted', (store.get('neondeck:midiMap') || '').includes('cc:11'), store.get('neondeck:midiMap'));

// unbind
midi.unbind('ch1:cc:11');
check('unbind removes the mapping', midi.map['ch1:cc:11'] === undefined);

// LED feedback
midi.feedback = true;
sent.length = 0;
midi.feedbackFor('deck:A:hotcue:0');
await new Promise((r) => setTimeout(r, 160));
const on = sent.find((m) => m[0] === 0x90 && m[1] === 36 && m[2] === 127);
const off = sent.find((m) => (m[0] === 0x80 || (m[0] === 0x90 && m[2] === 0)) && m[1] === 36);
check('LED note-on sent to output', !!on, JSON.stringify(sent));
check('LED note-off sent to output', !!off, JSON.stringify(sent));

// Mixtrack Go: the same note on two MIDI channels must stay on two decks.
fired.length = 0;
midi.applyPreset('mixtrackgo');
check('mixtrack go preset installed', Object.keys(midi.map).length === 56, Object.keys(midi.map).length + ' bindings');
fired.length = 0;
midi.handle({ data: [0x9f, 72, 127] }, midi.inputs[0]);
check('shift + load A flips the filter/low knob', fired[0] && fired[0][0] === 'filterlow', JSON.stringify(fired[0]));
fired.length = 0;

midi.handle({ data: [0x90, 0, 127] }, midi.inputs[0]);
midi.handle({ data: [0x91, 0, 127] }, midi.inputs[0]);
check('deck A play on channel 1', fired[0] && fired[0][0] === 'A:play' && fired[0][1] === 1, JSON.stringify(fired));
check('deck B play on channel 2', fired[1] && fired[1][0] === 'B:play', JSON.stringify(fired));

fired.length = 0;
midi.handle({ data: [0x90, 0, 0] }, midi.inputs[0]);
check('button release does not re-trigger', fired.length === 0, JSON.stringify(fired));

fired.length = 0;
midi.handle({ data: [0x94, 20, 127] }, midi.inputs[0]);
check('pad 1 on channel 5 fires deck A hotcue 1', fired[0] && fired[0][0] === 'hotcue0' && fired[0][1] === 1, JSON.stringify(fired[0]));

fired.length = 0;
midi.handle({ data: [0xbf, 0, 127] }, midi.inputs[0]);
midi.handle({ data: [0xbf, 0, 1] }, midi.inputs[0]);
check('browse encoder steps forward then back', fired[0] && fired[0][1] === 1 && fired[1] && fired[1][1] === -1, JSON.stringify(fired));

// Numark's tempo faders count 0 at the top and 127 at the bottom, so the
// binding flips them: the fader at the top must read +100 %, not -100 %.
fired.length = 0;
midi.handle({ data: [0xb0, 9, 64] }, midi.inputs[0]);
midi.handle({ data: [0xb0, 9, 0] }, midi.inputs[0]);
midi.handle({ data: [0xb0, 9, 127] }, midi.inputs[0]);
check('centred pitch fader is neutral at 64', fired[0] && Math.abs(fired[0][1] - 0.5) < 1e-9, JSON.stringify(fired[0]));
check('fader at the top of its travel is the fast end', fired[1] && Math.abs(fired[1][1] - 1) < 1e-9, JSON.stringify(fired[1]));
check('fader at the bottom is the slow end', fired[2] && Math.abs(fired[2][1]) < 1e-9, JSON.stringify(fired[2]));

// 14-bit tempo: CC 9 coarse + CC 41 fine is one control
midi.hiRes = {};
fired.length = 0;
midi.handle({ data: [0xb0, 41, 127] }, midi.inputs[0]);
check('the fine half alone does not jump the pitch', fired.length === 0, JSON.stringify(fired));

midi.handle({ data: [0xb0, 9, 100] }, midi.inputs[0]);
const coarseOnly = fired[fired.length - 1];
check('a lone coarse fader move still moves the pitch', coarseOnly[0] === 'A:pitch' && Math.abs(coarseOnly[1] - (1 - 100 / 127)) < 0.03, JSON.stringify(coarseOnly[1]));

midi.handle({ data: [0xb0, 41, 127] }, midi.inputs[0]);
const pair = fired[fired.length - 1];
check('coarse + fine combine into a 14-bit value', Math.abs(pair[1] - (1 - (100 * 128 + 127) / 16383)) < 1e-9, JSON.stringify(pair[1]));

const before14 = pair[1];
midi.handle({ data: [0xb0, 41, 126] }, midi.inputs[0]);
const fineStep = fired[fired.length - 1][1] - before14;
check('one fine step is 16384ths, not 128ths', Math.abs(fineStep - 1 / 16383) < 1e-9 && Math.abs(fineStep) < 1 / 127 / 10, fineStep);

fired.length = 0;
midi.handle({ data: [0xb1, 9, 64] }, midi.inputs[0]);
midi.handle({ data: [0xb1, 41, 0] }, midi.inputs[0]);
const pairB = fired[fired.length - 1];
check('deck B tempo fader is 14-bit too', pairB[0] === 'B:pitch' && Math.abs(pairB[1] - (8191 / 16383)) < 1e-9, JSON.stringify(pairB));

check('both tempo fader halves are bound', midi.map['ch1:cc:41'] === 'deck:A:pitch' && midi.map['ch2:cc:41'] === 'deck:B:pitch', midi.map['ch1:cc:41'] + ' / ' + midi.map['ch2:cc:41']);

// ACAPELLA / INSTRUMENTAL
// jog touch sensor and vinyl mode, both from the Go's own manual
fired.length = 0;
midi.handle({ data: [0x90, 80, 127] }, midi.inputs[0]);
midi.handle({ data: [0x80, 80, 0] }, midi.inputs[0]);
midi.handle({ data: [0x91, 80, 127] }, midi.inputs[0]);
check('jog touch reports press and release per deck',
  fired[0] && fired[0][0] === 'A:jogtouch' && fired[0][1] === 1 &&
  fired[1] && fired[1][0] === 'A:jogtouch' && fired[1][1] === 0 &&
  fired[2] && fired[2][0] === 'B:jogtouch' && fired[2][1] === 1,
  JSON.stringify(fired));

// The board sends note 6 for something of its own. Binding it to SHIFT+SYNC
// reset the deck's tempo on every one of those messages, so it stays unbound
// until the log names the real shift layer.
fired.length = 0;
midi.handle({ data: [0x90, 6, 127] }, midi.inputs[0]);
midi.handle({ data: [0x91, 6, 127] }, midi.inputs[0]);
check('note 6 does not reset the tempo', fired.length === 0 && midi.map['ch1:note:6'] === undefined, JSON.stringify(fired));

fired.length = 0;
midi.handle({ data: [0x9f, 73, 127] }, midi.inputs[0]);
check('shift + load B switches vinyl mode', fired[0] && fired[0][0] === 'vinyl', JSON.stringify(fired));

fired.length = 0;
midi.handle({ data: [0xbf, 12, 96] }, midi.inputs[0]);
check('the mixer cue-level knob drives the headphone level', fired[0] && fired[0][0] === 'cuelevel' && Math.abs(fired[0][1] - 96 / 127) < 1e-9, JSON.stringify(fired[0]));

check('acapella and instrumental are bound', midi.map['ch1:note:70'] === 'deck:A:acapella' && midi.map['ch2:note:70'] === 'deck:B:acapella' && midi.map['ch1:note:72'] === 'deck:A:instrumental' && midi.map['ch2:note:72'] === 'deck:B:instrumental', midi.map['ch1:note:70'] + ' / ' + midi.map['ch2:note:72']);

fired.length = 0;
midi.handle({ data: [0x90, 70, 127] }, midi.inputs[0]);
midi.handle({ data: [0x91, 72, 127] }, midi.inputs[0]);
check('ACAPELLA fires deck A, INSTRUMENTAL fires deck B', fired[0] && fired[0][0] === 'A:acapella' && fired[1] && fired[1][0] === 'B:instrumental', JSON.stringify(fired));

fired.length = 0;
midi.handle({ data: [0x90, 70, 0] }, midi.inputs[0]);
check('releasing ACAPELLA does not toggle it back', fired.length === 0, JSON.stringify(fired));

fired.length = 0;
midi.handle({ data: [0xb0, 6, 127] }, midi.inputs[0]);
check('jog reports backwards for 127', fired[0] && fired[0][0] === 'A:jog' && fired[0][1] === -1, JSON.stringify(fired[0]));

fired.length = 0;
midi.handle({ data: [0xb0, 6, 65] }, midi.inputs[0]);
check('jog backs up for 65 as well (two\'s complement)', fired[0] && fired[0][0] === 'A:jog' && fired[0][1] < 0, JSON.stringify(fired[0]));

fired.length = 0;
midi.handle({ data: [0xb0, 6, 63] }, midi.inputs[0]);
check('jog goes forward for 63', fired[0] && fired[0][1] > 0, JSON.stringify(fired[0]));

// every control the Go actually sends has to resolve to something
check('MODE button sits on the pad channel', midi.map['ch5:note:0'] === 'deck:A:padmode' && midi.map['ch6:note:0'] === 'deck:B:padmode', midi.map['ch5:note:0']);
check('play+shift restarts from the cue', midi.map['ch1:note:4'] === 'deck:A:restart' && midi.map['ch2:note:4'] === 'deck:B:restart');
check('cue+shift goes back to the cue', midi.map['ch1:note:5'] === 'deck:A:cuego');
check('fade fx is bound', midi.map['ch16:note:70'] === 'app:fadefx', midi.map['ch16:note:70']);
fired.length = 0;
midi.handle({ data: [0x9f, 70, 127] }, midi.inputs[0]);
check('fade fx button arms the crossfader effect once', fired.length === 1 && fired[0][0] === 'fadefx', JSON.stringify(fired));
fired.length = 0;
midi.handle({ data: [0x9f, 70, 0] }, midi.inputs[0]);
check('fade fx release does not arm it again', fired.length === 0, JSON.stringify(fired));
fired.length = 0;
check('shift pad row clears the same hot cue', midi.map['ch5:note:28'] === 'deck:A:hotcueclear:0' && midi.map['ch6:note:31'] === 'deck:B:hotcueclear:3');

// plug in a Mixtrack Go: the layout must load itself
const goStore = new Map();
const goAccess = {
  inputs: new Map([['go-1', dev('go-1', 'Numark Mixtrack Go')]]),
  outputs: new Map(),
  onstatechange: null,
};
const goCtx = vm.createContext({
  window: {},
  document: { getElementById: () => null },
  navigator: { requestMIDIAccess: async () => goAccess },
  localStorage: {
    getItem: (k) => (goStore.has(k) ? goStore.get(k) : null),
    setItem: (k, v) => goStore.set(k, v),
  },
  performance: { now: () => Date.now() },
  setTimeout,
  clearTimeout,
  console,
});
vm.runInContext(src('js/util.js'), goCtx);
vm.runInContext(src('js/midi.js'), goCtx);
const autoMidi = new goCtx.window.DJ.MIDI({ midiTargets: {}, onMidiChange() {} });
await autoMidi.ensureAccess();
check(
  'mixtrack go auto-maps on connect',
  autoMidi.preset === 'mixtrackgo' && Object.keys(autoMidi.map).length === 56,
  autoMidi.preset + ' / ' + Object.keys(autoMidi.map).length + ' bindings'
);

// our own older preset is refreshed so a controller gains the new controls
autoMidi.applyPreset('mixtrackgo');
autoMidi.map = { 'ch1:note:0': 'deck:A:play' };
autoMidi.access = null;
await autoMidi.ensureAccess();
check(
  'an older preset of ours is refreshed on connect',
  Object.keys(autoMidi.map).length === 56,
  Object.keys(autoMidi.map).length + ' bindings'
);

// an existing channel-aware map belongs to the user and is left alone
autoMidi.clearAll();
autoMidi.map['ch1:note:40'] = 'deck:A:hotcue:5';
autoMidi.access = null;
await autoMidi.ensureAccess();
check('a hand-made map is not overwritten', autoMidi.map['ch1:note:40'] === 'deck:A:hotcue:5' && Object.keys(autoMidi.map).length === 1, JSON.stringify(autoMidi.map));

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
