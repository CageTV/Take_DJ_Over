/* Web MIDI input: device discovery, click-to-learn, presets and LED feedback. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  // Generic 8-pad controller layout (Akai/Novation/Launchpad style note numbers)
  // plus the four most useful continuous controls.
  const PRESET = {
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

  class MIDI {
    constructor(app) {
      this.app = app;
      this.access = null;
      this.inputs = [];
      this.outputs = [];
      this.map = U.store.get('midiMap', {}) || {};
      this.feedback = !!U.store.get('midiFeedback', false);
      this.learnTarget = null;
      this.log = [];
      this.available = !!navigator.requestMIDIAccess;
      this.status = this.available ? 'idle' : 'unsupported';
      this.lastMessageAt = 0;
      this.messageCount = 0;
    }

    /* ------------------------------------------------------------- access */

    async ensureAccess() {
      if (!this.available) {
        this.status = 'unsupported';
        return false;
      }
      if (this.access) {
        this.status = this.inputs.length ? 'ready' : 'no-devices';
        return true;
      }
      try {
        this.access = await navigator.requestMIDIAccess({ sysex: false });
      } catch (err) {
        this.status = 'denied';
        console.warn('[midi] access denied:', err && err.message);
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
      if (this.app.onMidiChange) this.app.onMidiChange();
    }

    statusText() {
      switch (this.status) {
        case 'unsupported':
          return 'This browser has no Web MIDI. Use Chrome, Edge or Opera over http://127.0.0.1 or https.';
        case 'denied':
          return 'MIDI access was blocked. Click MIDI again and allow the permission prompt.';
        case 'no-devices':
          return 'Access granted, but no MIDI input is connected. Plug the controller in — devices appear automatically.';
        case 'ready':
          return this.inputs.length + ' input' + (this.inputs.length === 1 ? '' : 's') + ' connected' +
            (this.outputs.length ? ', ' + this.outputs.length + ' output' + (this.outputs.length === 1 ? '' : 's') : '');
        default:
          return 'Ready to connect.';
      }
    }

    /* ------------------------------------------------------------ messages */

    handle(e, input) {
      const data = e.data || [];
      if (!data.length) return;
      const status = data[0];
      const type = status & 0xf0;
      const d1 = data[1] || 0;
      const d2 = data[2] || 0;
      let key = null;
      let value = 0;

      if (type === 0x90 && d2 > 0) {
        key = 'note:' + d1;
        value = 1;
      } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
        key = 'note:' + d1;
        value = 0;
      } else if (type === 0xb0) {
        key = 'cc:' + d1;
        value = d2 / 127;
      } else {
        return;
      }

      this.lastMessageAt = performance.now();
      this.messageCount++;
      this.log.unshift((input.name || 'MIDI') + '  ' + key + '  ' + d2);
      if (this.log.length > 80) this.log.pop();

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

      const action = this.map[key];
      if (!action) return;
      const fire = this.app.midiTargets[action];
      if (fire) fire(value);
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
      if (el) el.classList.add('learning');
      U.toast('Move a knob/fader/pad on your controller to bind ' + action);
    }

    unbind(key) {
      delete this.map[key];
      U.store.set('midiMap', this.map);
    }

    applyDefaults() {
      Object.assign(this.map, PRESET);
      U.store.set('midiMap', this.map);
    }

    clearAll() {
      this.map = {};
      U.store.set('midiMap', this.map);
    }

    /* ------------------------------------------------------- LED feedback */

    sendNote(note, velocity) {
      if (!this.feedback || !this.outputs.length) return;
      const msg = velocity > 0 ? [0x90, note, velocity] : [0x80, note, 0];
      this.outputs.forEach((out) => {
        try {
          out.send(msg);
        } catch (err) {}
      });
    }

    feedbackFor(action) {
      if (!this.feedback || !this.outputs.length) return;
      Object.keys(this.map).forEach((key) => {
        if (this.map[key] !== action || !key.startsWith('note:')) return;
        const note = Number(key.slice(5));
        this.sendNote(note, 127);
        setTimeout(() => this.sendNote(note, 0), 90);
      });
    }
  }

  MIDI.PRESET = PRESET;
  DJ.MIDI = MIDI;
})();
