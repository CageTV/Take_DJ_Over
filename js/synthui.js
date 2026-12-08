/* The SYNTH tab: patch controls, presets, and three ways to play it (on-screen
 * keys, the computer keyboard, a MIDI keyboard). Sound comes from DJ.SynthEngine,
 * wired into the master bus so the synth sits on the same fader, limiter and
 * recorder as the decks. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;
  const S = DJ.SynthEngine;
  const F = S.fmt;

  // Computer keyboard as a piano: home row white keys, row above black keys.
  const KEYMAP = {
    KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8,
    KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17,
  };
  const KEY_COUNT = 25; // two octaves plus the top C
  const BLACK = [1, 3, 6, 8, 10];
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  const pct = (v) => Math.round(v * 100) + '%';
  const secs = (max) => (v) => {
    const s = F.envTime(v, max);
    return s < 1 ? Math.round(s * 1000) + 'ms' : s.toFixed(1) + 's';
  };

  class SynthPanel {
    // opts (studio tracks): { getPatch, getName, getEngine, onChange, onReplace, onNote }.
    // Without opts this is the DJ-tab synth, which keeps everything in localStorage.
    constructor(app, opts) {
      this.app = app;
      this.opts = opts || null;
      this.eng = null;
      this.visible = false;
      this.computerKeys = U.store.get('synthKeys', true);
      this.midiOn = U.store.get('synthMidi', true);
      this.wide = U.store.get('synthWide', true);
      this.base = U.store.get('synthBase', 48); // note of the left-most C
      this.patch = this.opts ? this.opts.getPatch() : Object.assign(S.initPatch(), U.store.get('synthPatch', {}));
      this.presetName = this.opts ? this.opts.getName() : U.store.get('synthPreset', 'Init');
      this.user = U.store.get('synthUser', {});
      this.ctl = {};
      this.keyEls = [];
      this.down = {}; // note -> number of sources holding it
      this.heldCode = {};
      this.pointerNotes = new Map();
      this.saveTimer = 0;
    }

    /* ------------------------------------------------------------ build */

    mount(el) {
      this.el = el;
      el.innerHTML =
        '<div class="syn">' +
        '<div class="syn-head">' +
        '<select data-ref="preset" title="Patch"></select>' +
        '<input data-ref="name" type="text" maxlength="24" placeholder="name" title="Name for SAVE">' +
        '<button class="chip" data-act="save" title="Keep the current sound under this name">SAVE</button>' +
        '<button class="chip" data-act="del" title="Delete this saved patch">DEL</button>' +
        '<span class="grow"></span>' +
        (this.opts ? '' : '<button class="chip" data-act="wide" title="Give the synth most of the bottom of the screen">WIDE</button>') +
        '<button class="chip" data-act="keys" title="While this tab is open, the computer keyboard plays notes (A-L white keys, W-P black keys, Z / X octave)">KEYS</button>' +
        '<button class="chip" data-act="midi" title="While this tab is open, a MIDI keyboard plays the synth">MIDI</button>' +
        '<button class="chip" data-act="panic" title="Silence every note">OFF</button>' +
        '</div>' +
        '<div class="syn-body" data-ref="body"></div>' +
        '<div class="syn-play">' +
        (this.opts ? '' : '<div class="syn-loop" data-ref="looper"></div>') +
        '<div class="syn-wheels">' +
        '<label title="Pitch bend: springs back to centre">BEND<input data-ref="bend" type="range" min="-1" max="1" step="0.001" value="0"></label>' +
        '<label title="Mod wheel: adds vibrato from the LFO">MOD<input data-ref="mod" type="range" min="0" max="1" step="0.001" value="0"></label>' +
        '<span class="syn-oct"><button class="chip" data-act="oct-" title="Octave down (Z)">−</button>' +
        '<b data-ref="octl"></b><button class="chip" data-act="oct+" title="Octave up (X)">+</button></span>' +
        '</div>' +
        '<div class="syn-piano" data-ref="piano"></div>' +
        '</div>' +
        '</div>';

      const $ = (r) => el.querySelector('[data-ref="' + r + '"]');
      this.body = $('body');
      this.presetSel = $('preset');
      this.nameIn = $('name');
      this.piano = $('piano');
      this.octl = $('octl');
      this.bendIn = $('bend');
      this.modIn = $('mod');

      if (!this.opts && DJ.SynthLooper) {
        this.looper = new DJ.SynthLooper(this.app, this);
        this.looper.mount($('looper'));
      }
      this.buildBody();
      this.buildPiano();
      this.fillPresets();
      this.paintHead();

      this.presetSel.addEventListener('change', () => this.loadPreset(this.presetSel.value));
      el.querySelector('[data-act="save"]').addEventListener('click', () => this.savePreset());
      el.querySelector('[data-act="del"]').addEventListener('click', () => this.deletePreset());
      el.querySelector('[data-act="panic"]').addEventListener('click', () => this.panic());
      el.querySelector('[data-act="keys"]').addEventListener('click', () => {
        this.computerKeys = !this.computerKeys;
        U.store.set('synthKeys', this.computerKeys);
        this.releaseComputerKeys();
        this.paintHead();
        U.toast(this.computerKeys ? 'Computer keys play the synth while this tab is open' : 'Computer keys back to DJ shortcuts');
      });
      const wideBtn = el.querySelector('[data-act="wide"]');
      if (wideBtn) {
        wideBtn.addEventListener('click', () => {
          this.wide = !this.wide;
          U.store.set('synthWide', this.wide);
          this.paintHead();
          this.applyWide();
        });
      }
      el.querySelector('[data-act="midi"]').addEventListener('click', () => {
        this.midiOn = !this.midiOn;
        U.store.set('synthMidi', this.midiOn);
        this.paintHead();
        U.toast(this.midiOn ? 'MIDI keyboard plays the synth while this tab is open' : 'MIDI keyboard ignored by the synth');
      });
      el.querySelector('[data-act="oct-"]').addEventListener('click', () => this.shiftOctave(-12));
      el.querySelector('[data-act="oct+"]').addEventListener('click', () => this.shiftOctave(12));

      this.bendIn.addEventListener('input', () => this.bend(Number(this.bendIn.value)));
      const springBack = () => {
        this.bendIn.value = 0;
        this.bend(0);
      };
      this.bendIn.addEventListener('pointerup', springBack);
      this.bendIn.addEventListener('pointercancel', springBack);
      this.bendIn.addEventListener('blur', springBack);
      this.modIn.addEventListener('input', () => this.modWheel(Number(this.modIn.value)));

      window.addEventListener('keydown', (e) => this.onKeyDown(e), true);
      window.addEventListener('keyup', (e) => this.onKeyUp(e), true);
      window.addEventListener('blur', () => this.releaseComputerKeys());
    }

    section(title, cls) {
      const s = U.h('<section class="syn-sec ' + (cls || '') + '"><h4>' + title + '</h4><div class="syn-row"></div></section>');
      this.body.appendChild(s);
      return s.querySelector('.syn-row');
    }

    knob(row, key, label, fmt, opts) {
      const def = S.PARAMS[key];
      const o = opts || {};
      const cell = U.h('<div class="syn-cell"><span class="syn-cap">' + label + '</span></div>');
      const k = new DJ.Knob({
        min: def[0], max: def[1], value: this.patch[key], default: def[2],
        size: o.size || 36, bipolar: !!o.bipolar, format: fmt,
        onChange: (v) => {
          if (o.round) v = Math.round(v);
          this.change(key, v);
        },
      });
      cell.appendChild(k.el);
      row.appendChild(cell);
      this.ctl[key] = { knob: k, round: !!o.round };
      return k;
    }

    select(row, key, label, list) {
      const cell = U.h('<div class="syn-cell sel"><span class="syn-cap">' + label + '</span><select></select></div>');
      const sel = cell.querySelector('select');
      list.forEach((it) => {
        const o = document.createElement('option');
        o.value = it.id;
        o.textContent = it.name;
        sel.appendChild(o);
      });
      sel.value = this.patch[key];
      sel.addEventListener('change', () => this.change(key, sel.value));
      row.appendChild(cell);
      this.ctl[key] = { select: sel };
    }

    buildBody() {
      const wavesList = S.WAVES.map((w) => ({ id: w.id, name: w.name }));

      let r = this.section('OSC 1');
      this.select(r, 'o1wave', 'Wave', wavesList);
      this.octSelect(r);
      this.knob(r, 'o1lvl', 'Level', pct);

      r = this.section('OSC 2');
      this.select(r, 'o2wave', 'Wave', wavesList);
      this.knob(r, 'o2semi', 'Semi', (v) => (Math.round(v) > 0 ? '+' : '') + Math.round(v), { bipolar: true, round: true });
      this.knob(r, 'o2fine', 'Fine', (v) => (Math.round(v) > 0 ? '+' : '') + Math.round(v) + 'c', { bipolar: true, round: true });
      this.knob(r, 'o2lvl', 'Level', pct);

      r = this.section('NOISE');
      this.knob(r, 'noise', 'Level', pct);

      r = this.section('FILTER');
      this.select(r, 'ftype', 'Type', S.FILTER_TYPES);
      this.knob(r, 'fcut', 'Freq', (v) => {
        const hz = F.cutHz(v);
        return hz >= 1000 ? (hz / 1000).toFixed(1) + 'k' : Math.round(hz) + 'Hz';
      });
      this.knob(r, 'fres', 'Res', pct);
      this.knob(r, 'fkey', 'Kbd', pct);
      this.knob(r, 'fenv', 'Env', (v) => (v > 0 ? '+' : '') + Math.round(v * 100) + '%', { bipolar: true });

      r = this.section('FILTER ENV');
      this.knob(r, 'fa', 'Attack', secs(4));
      this.knob(r, 'fd', 'Decay', secs(5));
      this.knob(r, 'fs', 'Sustain', pct);
      this.knob(r, 'fr', 'Release', secs(6));

      r = this.section('AMP ENV');
      this.knob(r, 'aa', 'Attack', secs(4));
      this.knob(r, 'ad', 'Decay', secs(5));
      this.knob(r, 'as', 'Sustain', pct);
      this.knob(r, 'ar', 'Release', secs(6));

      r = this.section('LFO');
      this.select(r, 'lwave', 'Wave', S.LFO_WAVES);
      this.knob(r, 'lrate', 'Rate', (v) => F.lfoHz(v).toFixed(1) + 'Hz');
      this.knob(r, 'lpitch', 'Pitch', pct);
      this.knob(r, 'lcut', 'Filter', pct);
      this.knob(r, 'lamp', 'Amp', pct);

      r = this.section('GLOBAL');
      this.knob(r, 'level', 'Level', pct);
      this.knob(r, 'glide', 'Glide', (v) => {
        const s = F.glideSec(v);
        return s < 0.01 ? 'off' : s < 1 ? Math.round(s * 1000) + 'ms' : s.toFixed(1) + 's';
      });
      this.knob(r, 'bend', 'Bend', (v) => Math.round(v) + 'st', { round: true });
      this.knob(r, 'voices', 'Voices', (v) => String(Math.round(v)), { round: true });
    }

    octSelect(row) {
      const cell = U.h('<div class="syn-cell sel"><span class="syn-cap">Octave</span><select></select></div>');
      const sel = cell.querySelector('select');
      [-2, -1, 0, 1, 2].forEach((n) => {
        const o = document.createElement('option');
        o.value = String(n);
        o.textContent = (n > 0 ? '+' : '') + n;
        sel.appendChild(o);
      });
      sel.value = String(this.patch.o1oct);
      sel.addEventListener('change', () => this.change('o1oct', Number(sel.value)));
      row.appendChild(cell);
      this.ctl.o1oct = { select: sel, number: true };
    }

    /* ----------------------------------------------------------- piano */

    buildPiano() {
      this.piano.innerHTML = '';
      this.keyEls = [];
      const whites = [];
      for (let i = 0; i < KEY_COUNT; i++) {
        const semi = i % 12;
        const black = BLACK.includes(semi);
        const el = document.createElement('div');
        el.className = 'pkey ' + (black ? 'blk' : 'wht');
        el.dataset.i = String(i);
        this.keyEls.push(el);
        if (!black) whites.push(el);
      }
      // White keys sit in a flex row; each black key hangs off the white key before it.
      const row = document.createElement('div');
      row.className = 'pkeys';
      this.keyEls.forEach((el, i) => {
        if (el.classList.contains('wht')) row.appendChild(el);
      });
      this.piano.appendChild(row);
      let w = 0;
      this.keyEls.forEach((el, i) => {
        if (el.classList.contains('wht')) {
          w++;
          return;
        }
        el.style.left = 'calc(' + (w / whites.length) * 100 + '% - ' + 0.28 * (100 / whites.length) / 1 + '%)';
        el.style.width = 0.56 * (100 / whites.length) + '%';
        this.piano.appendChild(el);
      });
      // Label every C with its octave number.
      this.keyEls.forEach((el, i) => {
        el.textContent = '';
        el.title = '';
      });
      this.paintOctave();

      const noteAt = (e) => {
        const t = document.elementFromPoint(e.clientX, e.clientY);
        const k = t && t.closest && t.closest('.pkey');
        if (!k || !this.piano.contains(k)) return null;
        const r = k.getBoundingClientRect();
        return { i: Number(k.dataset.i), vel: 0.35 + 0.65 * U.clamp((e.clientY - r.top) / r.height, 0, 1) };
      };
      this.piano.addEventListener('pointerdown', (e) => {
        const n = noteAt(e);
        if (!n) return;
        e.preventDefault();
        this.piano.setPointerCapture(e.pointerId);
        this.pointerNotes.set(e.pointerId, n.i);
        this.noteOn(this.base + n.i, n.vel);
      });
      this.piano.addEventListener('pointermove', (e) => {
        if (!this.pointerNotes.has(e.pointerId)) return;
        const n = noteAt(e);
        const cur = this.pointerNotes.get(e.pointerId);
        if (n && n.i !== cur) {
          this.noteOff(this.base + cur);
          this.pointerNotes.set(e.pointerId, n.i);
          this.noteOn(this.base + n.i, n.vel);
        }
      });
      const up = (e) => {
        if (!this.pointerNotes.has(e.pointerId)) return;
        this.noteOff(this.base + this.pointerNotes.get(e.pointerId));
        this.pointerNotes.delete(e.pointerId);
      };
      this.piano.addEventListener('pointerup', up);
      this.piano.addEventListener('pointercancel', up);
    }

    paintOctave() {
      const names = (this.base / 12) - 1;
      this.octl.textContent = 'C' + names;
      this.keyEls.forEach((el, i) => {
        el.classList.toggle('c', i % 12 === 0);
        el.dataset.label = i % 12 === 0 ? 'C' + ((this.base + i) / 12 - 1) : '';
        el.title = NOTE_NAMES[(this.base + i) % 12] + (Math.floor((this.base + i) / 12) - 1);
      });
    }

    shiftOctave(d) {
      this.releaseAll();
      this.base = U.clamp(this.base + d, 24, 84);
      U.store.set('synthBase', this.base);
      this.paintOctave();
    }

    /* ---------------------------------------------------------- patches */

    change(key, value) {
      this.patch[key] = value;
      if (this.opts) {
        this.opts.onChange(key, value);
        return;
      }
      if (this.eng) this.eng.set(key, value);
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => U.store.set('synthPatch', this.patch), 250);
    }

    applyToControls() {
      Object.keys(this.ctl).forEach((k) => {
        const c = this.ctl[k];
        if (c.knob) c.knob.set(this.patch[k], true);
        else if (c.select) c.select.value = String(this.patch[k]);
      });
    }

    fillPresets() {
      const sel = this.presetSel;
      sel.innerHTML = '';
      const add = (group, names) => {
        if (!names.length) return;
        const g = document.createElement('optgroup');
        g.label = group;
        names.forEach((n) => {
          const o = document.createElement('option');
          o.value = (group === 'Saved' ? 'u:' : 'f:') + n;
          o.textContent = n;
          g.appendChild(o);
        });
        sel.appendChild(g);
      };
      add('Factory', Object.keys(S.FACTORY));
      add('Saved', Object.keys(this.user));
      const want = this.user[this.presetName] ? 'u:' + this.presetName : 'f:' + this.presetName;
      if (Array.from(sel.options).some((o) => o.value === want)) sel.value = want;
      else if (this.opts) {
        const o = document.createElement('option');
        o.value = 'custom';
        o.textContent = '(edited patch)';
        sel.insertBefore(o, sel.firstChild);
        sel.value = 'custom';
      } else sel.value = 'f:Init';
    }

    loadPreset(value) {
      if (value === 'custom') return;
      const isUser = value.startsWith('u:');
      const name = value.slice(2);
      const src = isUser ? this.user[name] : S.FACTORY[name];
      if (!src) return;
      this.presetName = name;
      this.patch = Object.assign(S.initPatch(), src);
      if (this.opts) {
        this.opts.onReplace(this.patch, name);
        this.patch = this.opts.getPatch();
      } else {
        U.store.set('synthPreset', name);
        U.store.set('synthPatch', this.patch);
      }
      this.applyToControls();
      if (!this.opts && this.eng) this.eng.setAll(this.patch);
      this.nameIn.value = isUser ? name : '';
      this.paintHead();
    }

    savePreset() {
      const name = this.nameIn.value.trim();
      if (!name) {
        U.toast('Type a name next to SAVE first');
        return;
      }
      if (S.FACTORY[name]) {
        U.toast('That name belongs to a factory patch — pick another');
        return;
      }
      this.user[name] = Object.assign({}, this.patch);
      this.presetName = name;
      U.store.set('synthUser', this.user);
      U.store.set('synthPreset', name);
      this.fillPresets();
      this.paintHead();
      U.toast('Saved patch: ' + name, 'ok');
    }

    deletePreset() {
      const name = this.presetName;
      if (!this.user[name]) {
        U.toast('Only saved patches can be deleted');
        return;
      }
      delete this.user[name];
      U.store.set('synthUser', this.user);
      this.presetName = 'Init';
      this.fillPresets();
      this.loadPreset('f:Init');
      U.toast('Deleted patch: ' + name);
    }

    paintHead() {
      const el = this.el;
      if (!el) return;
      el.querySelector('[data-act="keys"]').classList.toggle('on', this.computerKeys);
      el.querySelector('[data-act="midi"]').classList.toggle('on', this.midiOn);
      const wb = el.querySelector('[data-act="wide"]');
      if (wb) wb.classList.toggle('on', this.wide);
      el.querySelector('[data-act="del"]').disabled = !this.user[this.presetName];
    }

    /* ----------------------------------------------------------- engine */

    ensure() {
      if (this.opts) {
        this.eng = this.opts.getEngine();
        return this.eng;
      }
      if (this.eng) return this.eng;
      const e = this.app.engine;
      if (!e || !e.ctx || !e.masterIn) return null;
      this.eng = new S(e.ctx, e.masterIn);
      this.eng.setAll(this.patch);
      return this.eng;
    }

    noteOn(note, vel) {
      const eng = this.ensure();
      if (!eng) {
        U.toast('Audio is not ready yet — click anywhere in the app first');
        return;
      }
      this.app.engine.resume();
      this.down[note] = (this.down[note] || 0) + 1;
      eng.noteOn(note, vel);
      this.paintKey(note, true);
      if (this.looper) this.looper.note(true, note, vel);
      if (this.opts && this.opts.onNote) this.opts.onNote(true, note, vel);
    }

    noteOff(note) {
      if (!this.down[note]) return;
      this.down[note]--;
      if (this.down[note] > 0) return;
      delete this.down[note];
      if (this.eng) this.eng.noteOff(note);
      this.paintKey(note, false);
      if (this.looper) this.looper.note(false, note, 0);
      if (this.opts && this.opts.onNote) this.opts.onNote(false, note, 0);
    }

    paintKey(note, on) {
      const el = this.keyEls[note - this.base];
      if (el) el.classList.toggle('on', on);
    }

    releaseAll() {
      Object.keys(this.down).forEach((n) => {
        if (this.eng) this.eng.noteOff(Number(n));
        this.paintKey(Number(n), false);
      });
      this.down = {};
      this.heldCode = {};
      this.pointerNotes.clear();
    }

    releaseComputerKeys() {
      Object.keys(this.heldCode).forEach((c) => this.noteOff(this.heldCode[c]));
      this.heldCode = {};
    }

    panic() {
      this.releaseAll();
      if (this.eng) this.eng.allOff();
      this.keyEls.forEach((el) => el.classList.remove('on'));
    }

    bend(v) {
      const eng = this.ensure();
      if (eng) eng.setBend(v * this.patch.bend);
    }

    modWheel(v) {
      this.modIn.value = v;
      const eng = this.ensure();
      if (eng) eng.setMod(v);
    }

    setVisible(v) {
      this.visible = v;
      this.applyWide();
      if (!v) {
        this.releaseAll();
        this.bendIn.value = 0;
      }
    }

    // WIDE widens the bottom-right pane at the library's expense, only while the
    // SYNTH tab is the one showing.
    applyWide() {
      if (this.opts) return;
      const foot = document.querySelector('footer.bottom');
      if (foot) foot.classList.toggle('syn-wide', this.visible && this.wide);
    }

    /* ------------------------------------------------------ computer keys */

    onKeyDown(e) {
      if (!this.visible || !this.computerKeys) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target && /input|select|textarea/i.test(e.target.tagName)) return;
      const code = e.code;
      if (code === 'KeyZ' || code === 'KeyX') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) this.shiftOctave(code === 'KeyZ' ? -12 : 12);
        return;
      }
      if (!(code in KEYMAP)) return;
      // These keys are DJ shortcuts too; while the synth tab is open the synth wins.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat || this.heldCode[code] != null) return;
      const note = this.base + KEYMAP[code];
      this.heldCode[code] = note;
      this.noteOn(note, e.shiftKey ? 1 : 0.8);
    }

    onKeyUp(e) {
      const code = e.code;
      if (this.heldCode[code] == null) return;
      e.stopImmediatePropagation();
      const note = this.heldCode[code];
      delete this.heldCode[code];
      this.noteOff(note);
    }

    /* ------------------------------------------------------------- MIDI */

    // Called by the MIDI layer for messages no DJ control claims. Returns true when
    // the synth took the message, so the caller can skip its own "no binding" path.
    midiMessage(type, d1, d2) {
      if (!this.visible || !this.midiOn) return false;
      if (type === 0x90 && d2 > 0) {
        this.noteOn(d1, d2 / 127);
        return true;
      }
      if (type === 0x80 || (type === 0x90 && d2 === 0)) {
        this.noteOff(d1);
        return true;
      }
      if (type === 0xe0) {
        const v = ((d2 << 7) | d1) / 8192 - 1;
        this.bendIn.value = v;
        this.bend(v);
        return true;
      }
      if (type === 0xb0) {
        if (d1 === 1) {
          this.modWheel(d2 / 127);
          return true;
        }
        if (d1 === 64) {
          const eng = this.ensure();
          if (eng) eng.setSustain(d2 >= 64);
          return true;
        }
        if (d1 === 123 || d1 === 120) {
          this.panic();
          return true;
        }
      }
      return false;
    }
  }

  DJ.SynthPanel = SynthPanel;
})();
