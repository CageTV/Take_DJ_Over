/* Web MIDI input: device discovery, click-to-learn, presets and LED feedback. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  /* Every binding key carries the MIDI channel it arrived on: "ch5:note:20".
     Controllers that spread one unit across channels (the Mixtrack Go sends deck A
     on ch1, deck B on ch2, its pads on ch5/6 and the mixer on ch16) would otherwise
     collide — deck A play and deck B play are both note 0. A key saved without a
     channel still matches any channel, so maps from older versions keep working. */

  // Generic 8-pad controller layout (Akai/Novation/Launchpad style note numbers)
  // plus the four most useful continuous controls.
  const GENERIC = {
    'note:36': 'deck:A:hotcue:0',
    'note:37': 'deck:A:hotcue:1',
    'note:38': 'deck:A:hotcue:2',
    'note:39': 'deck:A:hotcue:3',
    'note:40': 'deck:A:hotcue:4',
    'note:41': 'deck:A:hotcue:5',
    'note:42': 'deck:A:hotcue:6',
    'note:43': 'deck:A:hotcue:7',
    'note:44': 'deck:B:hotcue:0',
    'note:45': 'deck:B:hotcue:1',
    'note:46': 'deck:B:hotcue:2',
    'note:47': 'deck:B:hotcue:3',
    'note:48': 'deck:B:hotcue:4',
    'note:49': 'deck:B:hotcue:5',
    'note:50': 'deck:B:hotcue:6',
    'note:51': 'deck:B:hotcue:7',
    'cc:1': 'deck:A:filter',
    'cc:2': 'deck:B:filter',
    'cc:4': 'deck:A:channel',
    'cc:5': 'deck:B:channel',
    'cc:7': 'app:crossfader',
    'cc:8': 'app:master',
  };

  // Numark Mixtrack Go. Note/CC numbers and channels come from the controller's
  // Mixxx mapping: deck A's buttons/CCs on ch1, deck B's on ch2, deck A's pads on
  // ch5, deck B's pads on ch6, the mixer on ch16. The Go's lower pad row is 20-23
  // (hotcues) and its upper row is 28-31 (shift: clears that hotcue).
  // CC 9 is the tempo fader's coarse half and CC 41 its fine half: MIDI.HIRES
  // welds the two into one 14-bit value, so pitch moves in 16384 steps instead of
  // 128. The MODE button sits on the pad channel (ch5/ch6, note 0), not on the
  // deck channel, and PLAY+CUE each have a second, shifted note (4 and 5).
  // Notes 70 and 72 are the ACAPELLA and INSTRUMENTAL buttons; note 80 is the
  // jog wheel's touch sensor (press, then release).
  const MIXTRACK_GO = {
    // deck A — transport, pads, channel strip
    'ch1:note:0': 'deck:A:play',
    'ch1:note:1': 'deck:A:cue',
    'ch1:note:2': 'deck:A:sync',
    'ch1:note:27': 'deck:A:pfl',
    'ch1:note:70': 'deck:A:acapella',
    'ch1:note:72': 'deck:A:instrumental',
    'ch1:note:80': 'deck:A:jogtouch',
    'ch5:note:0': 'deck:A:padmode',
    'ch1:note:4': 'deck:A:restart',
    'ch1:note:5': 'deck:A:cuego',
    // SHIFT + SYNC stays unbound on purpose. The board sends note 6 for something
    // of its own, and assuming it was the shift layer meant every one of those
    // messages reset that deck's tempo mid-mix. Unbound buttons are written to
    // tdj-log.txt, so the real bytes can be read off the machine and bound here.
    // (VirtualDJ maps SHIFT+SYNC to pitch_reset; the action exists for that day.)
    'ch5:note:20': 'deck:A:hotcue:0',
    'ch5:note:21': 'deck:A:hotcue:1',
    'ch5:note:22': 'deck:A:hotcue:2',
    'ch5:note:23': 'deck:A:hotcue:3',
    'ch5:note:28': 'deck:A:hotcueclear:0',
    'ch5:note:29': 'deck:A:hotcueclear:1',
    'ch5:note:30': 'deck:A:hotcueclear:2',
    'ch5:note:31': 'deck:A:hotcueclear:3',
    'ch1:cc:22': 'deck:A:channel',
    'ch1:cc:26': 'deck:A:filter',
    'ch1:cc:9': 'deck:A:pitch',
    'ch1:cc:41': 'deck:A:pitch',
    'ch1:cc:6': 'deck:A:jog',
    // deck B
    'ch2:note:0': 'deck:B:play',
    'ch2:note:1': 'deck:B:cue',
    'ch2:note:2': 'deck:B:sync',
    'ch2:note:27': 'deck:B:pfl',
    'ch2:note:70': 'deck:B:acapella',
    'ch2:note:72': 'deck:B:instrumental',
    'ch2:note:80': 'deck:B:jogtouch',
    'ch6:note:0': 'deck:B:padmode',
    'ch2:note:4': 'deck:B:restart',
    'ch2:note:5': 'deck:B:cuego',
    'ch6:note:20': 'deck:B:hotcue:0',
    'ch6:note:21': 'deck:B:hotcue:1',
    'ch6:note:22': 'deck:B:hotcue:2',
    'ch6:note:23': 'deck:B:hotcue:3',
    'ch6:note:28': 'deck:B:hotcueclear:0',
    'ch6:note:29': 'deck:B:hotcueclear:1',
    'ch6:note:30': 'deck:B:hotcueclear:2',
    'ch6:note:31': 'deck:B:hotcueclear:3',
    'ch2:cc:22': 'deck:B:channel',
    'ch2:cc:26': 'deck:B:filter',
    'ch2:cc:9': 'deck:B:pitch',
    'ch2:cc:41': 'deck:B:pitch',
    'ch2:cc:6': 'deck:B:jog',
    // mixer — channel 16
    'ch16:cc:8': 'app:crossfader',
    'ch16:cc:10': 'app:master',
    'ch16:note:2': 'app:load:A',
    'ch16:note:3': 'app:load:B',
    'ch16:note:7': 'app:load',
    'ch16:cc:0': 'app:browse',
    'ch16:cc:12': 'app:cuelevel',
    'ch16:note:70': 'app:fadefx',
    // SHIFT + LOAD B: vinyl/scratch mode on both decks (the Go's own manual).
    // SHIFT + LOAD A: the Filter/Low knob's mode on both decks. That one knob is the
    // only EQ control the board has, so this switch is what lets it reach the bass.
    'ch16:note:72': 'app:filterlow',
    'ch16:note:73': 'app:vinyl',
  };

  // Mixtrack Go lights, as [channel, note]. Each light sits on its own button's
  // note (deck A ch1 / deck B ch2, pads ch5 / ch6, mixer ch16); 127 lights it
  // and 0 puts it out. The VirtualDJ mapping lists these same lights: PLAY, CUE,
  // SYNC, PFL, LOAD, FADE FX, ACAPELLA, INSTRUMENTAL and the pads.
  const GO_LEDS = {
    deck: {
      play: (id) => [id === 'A' ? 1 : 2, 0],
      cue: (id) => [id === 'A' ? 1 : 2, 1],
      sync: (id) => [id === 'A' ? 1 : 2, 2],
      pfl: (id) => [id === 'A' ? 1 : 2, 27],
      acapella: (id) => [id === 'A' ? 1 : 2, 70],
      instrumental: (id) => [id === 'A' ? 1 : 2, 72],
    },
    pad: (id, i) => [id === 'A' ? 5 : 6, 20 + i],
    mixer: { loadA: [16, 2], loadB: [16, 3], fadefx: [16, 70] },
  };

  class MIDI {
    constructor(app) {
      this.app = app;
      this.access = null;
      this.inputs = [];
      this.outputs = [];
      this.map = U.store.get('midiMap', {}) || {};
      this.preset = U.store.get('midiPreset', '') || '';
      this.importedLabel = U.store.get('midiImported', '') || '';
      this.leds = U.store.get('midiLeds', {}) || {};
      this.importNote = '';
      this.feedback = !!U.store.get('midiFeedback', false);
      this.learnTarget = null;
      this.dirty = !!U.store.get('midiDirty', false);
      this.traceOn = U.store.get('midiTrace', true);
      this.traceSeen = new Map();
      this.hiRes = {};
      this.traceCount = 0;
      this.log = [];
      this.available = !!navigator.requestMIDIAccess;
      this.status = this.available ? 'idle' : 'unsupported';
      this.lastMessageAt = 0;
      this.messageCount = 0;
      this.deviceReport = '';
    }

    /* ------------------------------------------------------------- access */

    async ensureAccess() {
      if (!this.available) {
        this.status = 'unsupported';
        this.reportDevices();
        return false;
      }
      if (this.access) {
        this.status = this.inputs.length ? 'ready' : 'no-devices';
        return true;
      }
      // SysEx is asked for so the Go can be woken out of its demo light show
      // (see wakeController). Chrome asks the person once; if they say no, MIDI
      // still opens without it and only the wake-up message is lost.
      try {
        try {
          this.access = await navigator.requestMIDIAccess({ sysex: true });
          this.sysex = true;
        } catch (e) {
          this.access = await navigator.requestMIDIAccess({ sysex: false });
          this.sysex = false;
        }
      } catch (err) {
        this.status = 'denied';
        console.warn('[midi] access denied:', err && err.message);
        this.reportDevices();
        if (this.app.onMidiChange) this.app.onMidiChange();
        return false;
      }
      this.access.onstatechange = () => this.refresh();
      this.refresh();
      return this.inputs.length > 0;
    }

    refresh() {
      if (!this.access) return;
      this.inputs = Array.from(this.access.inputs.values());
      this.outputs = Array.from(this.access.outputs.values());
      this.inputs.forEach((input) => {
        input.onmidimessage = (e) => this.handle(e, input);
      });
      this.status = this.inputs.length ? 'ready' : 'no-devices';
      this.reportDevices();
      this.autoMap();
      this.wakeController();
      if (this.app.onMidiChange) this.app.onMidiChange();
    }

    // Writes what Web MIDI can actually see to tdj-log.txt. A machine that
    // cannot find the controller then says so in the log, with the exact port
    // names Windows handed the browser, instead of failing silently.
    reportDevices() {
      const describe = (d) => {
        const label = [d.name || '(unnamed)', d.manufacturer].filter(Boolean).join(' / ');
        return d.state && d.state !== 'connected' ? label + ' (' + d.state + ')' : label;
      };
      const ins = this.inputs.map(describe);
      const outs = this.outputs.map((d) => d.name || '(unnamed)');
      const line = 'midi: ' + this.status + ' — ' + ins.length + ' input(s)' +
        (ins.length ? ': ' + ins.join(' | ') : '') +
        ' — ' + outs.length + ' output(s)' + (outs.length ? ': ' + outs.join(' | ') : '');
      if (line === this.deviceReport) return;
      this.deviceReport = line;
      this.logLine(line);
    }

    logLine(line) {
      try {
        fetch('/log', { method: 'POST', headers: { 'x-tdj-convert': '1' }, body: line }).catch(() => {});
      } catch (e) {
        /* not served by launch.mjs: nothing to write to */
      }
    }

    // Plug a known controller in and its full layout loads itself. An existing
    // channel-aware map is the user's own work and is left alone.
    autoMap() {
      const nameMatch = this.inputs.find((i) => MIDI.PRESETS.mixtrackgo.match.test(i.name || ''));
      // Some Windows MIDI stacks name the port after the driver ("USB Audio
      // Device", "MIDIIN2") and never the product. With one input there is
      // nothing to choose between, so that single device gets the layout.
      const only = !nameMatch && this.inputs.length === 1 ? this.inputs[0] : null;
      const device = nameMatch || only;
      if (!device) return;
      const channelAware = Object.keys(this.map).some((k) => /^ch\d+:/.test(k));
      // Our own preset is reloaded when a newer build adds controls; anything the
      // user mapped or edited themselves is theirs and is never overwritten.
      const ours = this.preset === 'mixtrackgo' && !this.dirty;
      if (channelAware && !ours) return;
      const size = Object.keys(MIDI.PRESETS.mixtrackgo.map).length;
      if (ours && Object.keys(this.map).length === size) return;
      this.applyPreset('mixtrackgo');
      U.toast(only
        ? 'MIDI input ' + (only.name || 'device') + ' — MixTrack Go layout loaded'
        : 'Numark Mixtrack Go detected — full mapping loaded', 'ok');
    }

    statusText() {
      switch (this.status) {
        case 'unsupported':
          return 'This browser has no Web MIDI. Use Chrome, Edge or Opera over http://127.0.0.1 or https.';
        case 'denied':
          return 'MIDI access was blocked. Click MIDI again and allow the permission prompt.';
        case 'no-devices':
          return 'Access granted, but no MIDI input is connected. Plug the controller in — devices appear automatically.';
        case 'ready': {
          const name = this.inputs.length === 1 ? (this.inputs[0].name || '').trim() : '';
          return this.inputs.length + ' input' + (this.inputs.length === 1 ? '' : 's') + ' connected' +
            (name ? ' — ' + (name.length > 34 ? name.slice(0, 33) + '…' : name) : '') +
            (this.outputs.length ? ', ' + this.outputs.length + ' output' + (this.outputs.length === 1 ? '' : 's') : '');
        }
        default:
          return 'Ready to connect.';
      }
    }

    presetLabel() {
      if (this.preset === 'imported') return (this.importedLabel || 'imported mapping') + ' (Mixxx import)';
      const p = MIDI.PRESETS[this.preset];
      return p ? p.label : 'none';
    }

    // A Mixxx .midi.xml, turned into this console's bindings. Only direct
    // controls can cross over: a mapping whose `<key>` is a function keeps its
    // logic in its own script file, which a browser cannot run, so those are
    // reported instead of half-guessed. A file that yields nothing leaves the
    // current map alone.
    importMixxx(text) {
      const r = DJ.MixxMap.parse(text);
      if (r.error) return r;
      const skipped = Object.keys(r.skipped)
        .filter((k) => r.skipped[k])
        .map((k) => r.skipped[k] + ' ' + k)
        .join(', ');
      r.summary =
        r.mapped + ' of ' + r.controls + ' controls' +
        (r.ledCount ? ' · ' + r.ledCount + ' LED' + (r.ledCount === 1 ? '' : 's') : '') +
        (skipped ? ' · ignored: ' + skipped : '');
      if (!r.mapped) {
        this.importNote = (r.name || 'That mapping') + ': nothing could be bound — ' + (skipped || 'no controls found');
        return r;
      }
      this.map = Object.assign({}, r.bindings);
      this.leds = r.leds || {};
      U.store.set('midiLeds', this.leds);
      this.preset = 'imported';
      this.importedLabel = r.name || 'Imported mapping';
      this.dirty = true;
      this.hiRes = {};
      this.importNote = (r.name || 'Mapping') + ' — ' + r.summary;
      U.store.set('midiMap', this.map);
      U.store.set('midiPreset', 'imported');
      U.store.set('midiImported', this.importedLabel);
      U.store.set('midiDirty', true);
      return r;
    }

    /* ------------------------------------------------------------ messages */

    handle(e, input) {
      const data = e.data || [];
      if (!data.length) return;
      const status = data[0];
      const type = status & 0xf0;
      const channel = (status & 0x0f) + 1;
      const d1 = data[1] || 0;
      const d2 = data[2] || 0;
      let base = null;
      let value = 0;

      if (type === 0x90 && d2 > 0) {
        base = 'note:' + d1;
        value = 1;
      } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
        base = 'note:' + d1;
        value = 0;
      } else if (type === 0xb0) {
        base = 'cc:' + d1;
        value = d2 / 127;
      } else if (type === 0xe0) {
        // Pitch bend is not a DJ control; only the synth listens for it.
        const tgt = this.app.midiTarget && this.app.midiTarget();
        if (tgt) tgt.midiMessage(type, d1, d2);
        return;
      } else {
        return;
      }

      const key = 'ch' + channel + ':' + base;
      const bound = this.map[key] !== undefined ? this.map[key] : this.map[base];

      this.lastMessageAt = performance.now();
      this.messageCount++;
      this.log.unshift(
        (input.name || 'MIDI') + '  ch' + channel + '  ' + base + '  ' + d2 +
          (this.learnTarget ? '  → learn' : bound ? '  → ' + bound : '  → no binding')
      );
      if (this.log.length > 80) this.log.pop();
      this.trace(input, channel, base, d2, this.learnTarget ? 'learn' : bound || '');

      if (this.learnTarget) {
        const target = this.learnTarget;
        this.learnTarget = null;
        this.map[key] = target.action;
        U.store.set('midiMap', this.map);
        if (target.el) target.el.classList.remove('learning');
        U.toast('MIDI bound: ' + key + ' → ' + target.action, 'ok');
        if (this.app.onMidiChange) this.app.onMidiChange();
        return;
      }

      const action = bound;
      if (!action) {
        // Nothing in the DJ map claims this note or controller: while the SYNTH tab
        // is open it is the synth's (a MIDI keyboard, mod wheel, sustain pedal).
        const tgt = this.app.midiTarget && this.app.midiTarget();
        if (tgt) tgt.midiMessage(type, d1, d2);
        return;
      }
      const fire = this.app.midiTargets[action];
      if (!fire) return;

      // Numark's tempo faders report their travel upside down: 0 with the fader
      // at the top, 127 at the bottom. Mixxx inverts them for exactly this reason
      // ("pitch slides are inverted, to match with the screen, otherwise it is
      // very confusing"). Flipping here keeps one direction everywhere: up on the
      // board is up on screen and faster on the deck.
      const send = MIDI.INVERT[action] ? (v) => fire(1 - v) : (v) => fire(v);

      // 14-bit controls arrive as two CCs: the coarse one (n) and a fine one 32
      // above it (n+32). The Go's tempo faders are CC 9 + CC 41, so pitch comes
      // in 16384 steps instead of 128 — small enough to nudge a mix by 0.01 %.
      // Both halves are kept per action; a fine half that arrives first waits for
      // its coarse half, and a controller that only sends CC 9 still works at
      // 7-bit resolution exactly as before.
      const hires = type === 0xb0 ? MIDI.HIRES[action] : null;
      if (hires && (d1 === hires.coarse || d1 === hires.fine)) {
        const slot = (this.hiRes[action] = this.hiRes[action] || { coarse: null, fine: null });
        slot[d1 === hires.coarse ? 'coarse' : 'fine'] = d2;
        if (slot.coarse == null) return;
        // With no fine half this is a plain 7-bit control, so it keeps the detent
        // handling every other 7-bit knob gets; with both halves the pair is
        // already exact, and 8192 lands on the centre by itself.
        if (slot.fine == null) {
          send(MIDI.CENTERED[action]
            ? (U.clamp((slot.coarse - 64) / 63, -1, 1) + 1) / 2
            : slot.coarse / 127);
          return;
        }
        send((slot.coarse * 128 + slot.fine) / 16383);
        return;
      }

      // Relative controls (jog wheels, encoders) report a step, not a position.
      const dir = MIDI.RELATIVE[action];
      if (dir) {
        const step = U.clamp(signedStep(d2), -4, 4);
        if (step) fire(step * dir, { relative: true });
        return;
      }
      // Centred pots report 64 at the detent; keep that as the neutral position.
      if (type === 0xb0 && MIDI.CENTERED[action]) {
        send((U.clamp((d2 - 64) / 63, -1, 1) + 1) / 2);
        return;
      }
      send(value);
    }

    /* -------------------------------------------------------------- learn */

    learn(el, action) {
      if (!this.available) {
        U.toast('Web MIDI is not available in this browser', 'bad');
        return;
      }
      if (this.status === 'denied' || this.status === 'idle') {
        this.ensureAccess().then((ok) => {
          if (ok) U.toast('Move a control on your MIDI device to bind ' + action);
          else U.toast('Allow MIDI access first (click MIDI)', 'bad');
        });
      }
      if (this.learnTarget && this.learnTarget.el) this.learnTarget.el.classList.remove('learning');
      this.learnTarget = { el, action };
      this.markDirty();
      if (el) el.classList.add('learning');
      U.toast('Move a knob/fader/pad on your controller to bind ' + action);
    }

    // A map the user touched is theirs: auto-detection stops overwriting it.
    markDirty() {
      this.dirty = true;
      U.store.set('midiDirty', true);
    }

    // Every action this console can perform that the current map has no control
    // for: the short list worth learning, rather than all of them.
    unboundActions() {
      const bound = new Set(Object.keys(this.map).map((k) => this.map[k]));
      const all = this.app && this.app.midiTargets ? Object.keys(this.app.midiTargets) : [];
      return all.filter((a) => !bound.has(a)).sort();
    }

    unbind(key) {
      delete this.map[key];
      U.store.set('midiMap', this.map);
      this.markDirty();
    }

    applyPreset(name) {
      const preset = MIDI.PRESETS[name];
      if (!preset) return false;
      this.map = Object.assign({}, preset.map);
      this.preset = name;
      this.dirty = false;
      this.hiRes = {};
      this.leds = {};
      U.store.set('midiMap', this.map);
      U.store.set('midiLeds', this.leds);
      U.store.set('midiPreset', name);
      U.store.set('midiDirty', false);
      return true;
    }

    applyDefaults() {
      return this.applyPreset('generic');
    }

    clearAll() {
      this.map = {};
      this.preset = '';
      this.hiRes = {};
      this.dirty = false;
      this.leds = {};
      U.store.set('midiMap', this.map);
      U.store.set('midiLeds', this.leds);
      U.store.set('midiPreset', '');
      U.store.set('midiDirty', false);
    }

    /* -------------------------------------------------------------- trace */

    // Writes one line per distinct press to tdj-log.txt, so a controller that
    // does not behave can be read back from the log on that machine, without a
    // developer console. Repeated values from one control are collapsed.
    trace(input, channel, base, value, action) {
      // An unbound button is always written to the log: that is how an unmapped
      // shift layer gets identified on a machine nobody can sit in front of.
      // Continuous controls still only go in with TRACE on, so a spinning jog
      // wheel cannot fill the file.
      const orphan = !action && base.indexOf('note:') === 0;
      if ((!this.traceOn && !orphan) || this.traceCount > 600) return;
      const now = performance.now();
      const id = (input.name || 'device') + '|' + channel + '|' + base + '|' + value;
      if (now - (this.traceSeen.get(id) || -1e9) < 150) return;
      this.traceSeen.set(id, now);
      this.traceCount++;
      const line = 'MIDI ' + (input.name || 'device') + '  ch' + channel + '  ' + base + '  v=' + value +
        (action === 'learn' ? '  (learn)' : action ? '  → ' + action : '  → NO BINDING');
      this.logLine(line);
    }

    /* ------------------------------------------------- Mixtrack Go lights */

    // Out of the box the Go runs a demo light show ("Vegas mode") until DJ
    // software takes it over. Serato/Traktor do that with the universal MIDI
    // Device Identity Request; the show stops and the lights are the software's.
    // After that every light is set from the console's state and re-sent only
    // when it changes.
    goOutput() {
      const outs = this.outputs || [];
      return outs.find((o) => /mixtrack/i.test(o.name || '')) || null;
    }

    wakeController() {
      const out = this.goOutput();
      // Only a port that names itself a Mixtrack: these notes mean nothing to
      // another controller. (Windows names it "Numark MixTrack Go".)
      const isGo = out && /mixtrack/i.test(out.name || '');
      if (!isGo) {
        this.goOut = null;
        return;
      }
      if (this.goOut === out) return;
      this.goOut = out;
      this.ledState = {};
      let woke = 'not sent (SysEx not allowed)';
      if (this.sysex) {
        try {
          out.send([0xf0, 0x7e, 0x00, 0x06, 0x01, 0xf7]);
          out.send([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]);
          woke = 'sent';
        } catch (err) {
          woke = 'failed: ' + err.message;
        }
      }
      // Every light dark first, so nothing of the demo is left lit.
      Object.keys(GO_LEDS.deck).forEach((k) => ['A', 'B'].forEach((id) => this._goLed(id + k, GO_LEDS.deck[k](id), false, true)));
      ['A', 'B'].forEach((id) => [0, 1, 2, 3].forEach((i) => this._goLed(id + 'pad' + i, GO_LEDS.pad(id, i), false, true)));
      Object.keys(GO_LEDS.mixer).forEach((k) => this._goLed(k, GO_LEDS.mixer[k], false, true));
      this.logLine('midi: Mixtrack Go lights taken over - wake-up ' + woke + ' (' + (out.name || 'output') + ')');
      this.updateLeds();
    }

    _goLed(key, def, on, force) {
      if (!this.goOut || !def) return;
      if (!force && this.ledState[key] === on) return;
      this.ledState[key] = on;
      try {
        this.goOut.send([0x90 + def[0] - 1, def[1], on ? 0x7f : 0x00]);
      } catch (err) {}
    }

    // Called a few times a second by the app.
    updateLeds() {
      if (!this.goOut) return;
      const app = this.app;
      if (!app || !app.decks) return;
      ['A', 'B'].forEach((id) => {
        const d = app.decks && app.decks[id];
        if (!d) return;
        const other = app.decks[id === 'A' ? 'B' : 'A'];
        const loaded = !!d.buffer;
        const synced = loaded && other && other.buffer && d.bpm && other.bpm &&
          Math.abs(d.effectiveBpm - other.effectiveBpm) < 0.05;
        const st = {
          play: loaded && !!d.playing,
          cue: loaded && !d.playing,
          sync: !!synced,
          pfl: !!d.cueOn,
          acapella: d.stemMode === 'acapella',
          instrumental: d.stemMode === 'instrumental',
        };
        Object.keys(st).forEach((k) => this._goLed(id + k, GO_LEDS.deck[k](id), st[k]));
        const bank = (d.midiPadBank || 0) * 4;
        for (let i = 0; i < 4; i++) {
          let on = false;
          const mode = d.padMode || 'hotcue';
          if (mode === 'hotcue') on = !!(d.hotcues && d.hotcues[bank + i] != null);
          else if (mode === 'loop') on = !!(d.loop && d.loop.active);
          else if (mode === 'stems') on = d.stemMode !== 'off' || (d.stemMutes && Object.values(d.stemMutes).some(Boolean));
          this._goLed(id + 'pad' + i, GO_LEDS.pad(id, i), on);
        }
      });
      this._goLed('loadA', GO_LEDS.mixer.loadA, !!(app.decks.A && app.decks.A.buffer));
      this._goLed('loadB', GO_LEDS.mixer.loadB, !!(app.decks.B && app.decks.B.buffer));
      this._goLed('fadefx', GO_LEDS.mixer.fadefx, !!app.fadeFxOn);
    }

    /* ------------------------------------------------------- LED feedback */

    // The light for an action, as the mapping describes it: its own status byte,
    // note or CC number, and the values that mean on and off.
    hasLed(action) {
      return !!this.leds[action];
    }

    sendLed(def, on) {
      if (!this.outputs.length || !def) return;
      const ch = U.clamp((def.ch || 1) - 1, 0, 15);
      const msg = [(def.type === 'cc' ? 0xb0 : 0x90) + ch, def.num, on ? def.on : def.off];
      this.outputs.forEach((out) => {
        try {
          out.send(msg);
        } catch (err) {}
      });
    }

    sendNote(note, velocity, channel) {
      if (!this.feedback || !this.outputs.length) return;
      const ch = U.clamp((channel || 1) - 1, 0, 15);
      const msg = velocity > 0 ? [0x90 + ch, note, velocity] : [0x80 + ch, note, 0];
      this.outputs.forEach((out) => {
        try {
          out.send(msg);
        } catch (err) {}
      });
    }

    feedbackFor(action) {
      // The Go's lights follow the console's state (updateLeds); a 90 ms flash
      // would switch a lit PLAY or PFL off under the person's finger.
      if (this.goOut) return;
      if (!this.feedback || !this.outputs.length) return;
      const led = this.leds[action];
      if (led) {
        this.sendLed(led, true);
        setTimeout(() => this.sendLed(led, false), 90);
        return;
      }
      Object.keys(this.map).forEach((key) => {
        if (this.map[key] !== action) return;
        const m = /^(?:ch(\d+):)?note:(\d+)$/.exec(key);
        if (!m) return;
        const channel = m[1] ? Number(m[1]) : 1;
        const note = Number(m[2]);
        this.sendNote(note, 127, channel);
        setTimeout(() => this.sendNote(note, 0, channel), 90);
      });
    }
  }

  // Preset registry: the panel offers these, and autoMap() picks one on plug-in.
  MIDI.PRESETS = {
    generic: {
      label: 'Generic 8-pad controller',
      match: /$^/,
      map: GENERIC,
    },
    mixtrackgo: {
      label: 'Numark Mixtrack Go',
      match: /mixtrack|numark/i,
      map: MIXTRACK_GO,
    },
  };

  // Actions whose CC value is a direction. The sign flips controls that report
  // 127 for "turned left" (the Go's jogs).
  MIDI.RELATIVE = {
    'app:browse': -1,
    'deck:A:jog': 1,
    'deck:B:jog': 1,
  };

  // Jog wheels and encoders send a step, not a position. Controllers use one of
  // two conventions: 1/127, or two's complement (1..63 forward, 65..127 back).
  // Reading both means a wheel that only turned one way now turns both.
  function signedStep(v) {
    if (v === 0) return 0;
    if (v > 64) return v - 128;
    return v;
  }

  // Actions that arrive as a 14-bit pair: a coarse CC n plus a fine CC n+32.
  // The Mixtrack Go's tempo faders send CC 9 (coarse) and CC 41 (fine) on each
  // deck channel, and both map to the same action so handle() can weld them.
  MIDI.HIRES = {
    'deck:A:pitch': { coarse: 9, fine: 41 },
    'deck:B:pitch': { coarse: 9, fine: 41 },
  };

  // Actions whose knob/pot sits at 64 in the neutral position.
  // Actions whose control sits at 0 when it is at the top of its travel.
  MIDI.INVERT = {
    'deck:A:pitch': true,
    'deck:B:pitch': true,
  };

  MIDI.CENTERED = {
    'deck:A:pitch': true,
    'deck:B:pitch': true,
    'deck:A:filter': true,
    'deck:B:filter': true,
  };

  MIDI.PRESET = GENERIC;
  DJ.MIDI = MIDI;
})();
