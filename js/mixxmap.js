/* Mixxx MIDI mapping importer.
   Mixxx mappings are plain XML: a group ([Channel1], [Master], …), a control
   name, and the status byte plus note/CC that produces it. Everything that is
   a direct control can be translated to one of this console's actions. The rest
   — controls whose `<key>` is a function like `Controller.deck[0].gain.input`
   and whose `<options>` hold `<script-binding/>` — is logic living in the
   mapping's own JavaScript file, which a browser cannot run, so those are
   counted and named rather than guessed at. */
(function () {
  'use strict';
  const DJ = window.DJ;

  // Mixxx control names, from res/controllers/*.midi.xml and Mixxx's own
  // src/controllers documentation. Two spellings exist for several controls
  // because the name changed between Mixxx versions.
  const CHANNEL_KEYS = {
    play: 'play',
    cue_default: 'cue',
    cue: 'cue',
    sync_enabled: 'sync',
    sync: 'sync',
    pfl: 'pfl',
    headphone: 'pfl',
    volume: 'channel',
    filter: 'filter',
    filterLow: '',
    rate: 'pitch',
    pitch: 'pitch',
    wheel: 'jog',
    jog: 'jog',
    LoadSelectedTrack: 'load',
  };

  const APP_KEYS = {
    crossfader: 'crossfader',
    gain: 'master',
    headGain: 'cuelevel',
    headVolume: 'cuelevel',
  };

  // Namespaced files prefix every tag; older mappings use plain ones. Both are
  // read with the same lookup.
  function tags(el, name) {
    const plain = el.getElementsByTagName(name);
    if (plain.length) return plain;
    return el.getElementsByTagNameNS('*', name);
  }

  function childText(el, tag) {
    const kids = tags(el, tag);
    return kids.length ? (kids[0].textContent || '').trim() : '';
  }

  function has(el, tag) {
    return tags(el, tag).length > 0;
  }

  function parseNum(text) {
    if (!text) return null;
    const t = String(text).trim().toLowerCase();
    const n = t.indexOf('0x') === 0 ? parseInt(t.slice(2), 16) : Number(t);
    return Number.isFinite(n) ? n : null;
  }

  function deckOf(group) {
    const m = /^\[Channel([12])\]/i.exec(group || '');
    return m ? (m[1] === '1' ? 'A' : 'B') : null;
  }

  // group + key -> one of the actions this console listens for, or a reason why
  // it cannot be one.
  function actionFor(group, key) {
    if (!key) return { reason: 'no control name' };
    if (key.indexOf('.') >= 0) return { reason: 'script' };
    const deck = deckOf(group);
    if (deck) {
      const hot = /^hotcue_([1-8])_(activate|clear)$/.exec(key);
      if (hot) {
        const which = hot[2] === 'activate' ? 'hotcue' : 'hotcueclear';
        return { action: 'deck:' + deck + ':' + which + ':' + (Number(hot[1]) - 1) };
      }
      const k = CHANNEL_KEYS[key];
      if (k === undefined || k === '') return { reason: 'no action' };
      if (k === 'load') return { action: 'app:load:' + deck };
      return { action: 'deck:' + deck + ':' + k };
    }
    if (/^\[Master\]/i.test(group || '')) {
      const a = APP_KEYS[key];
      return a ? { action: 'app:' + a } : { reason: 'no action' };
    }
    if (/^\[Playlist\]/i.test(group || '') && /^Select(Track|NextTrack)/.test(key)) {
      return key.indexOf('Knob') >= 0 || key.indexOf('Encoder') >= 0 || key.indexOf('Next') >= 0
        ? { action: 'app:browse' }
        : { reason: 'no action' };
    }
    return { reason: group ? 'not a deck control' : 'no group' };
  }

  DJ.MixxMap = {
    parse(text) {
      const out = {
        name: '',
        author: '',
        controls: 0,
        mapped: 0,
        duplicates: 0,
        outputs: 0,
        skipped: {},
        unknown: [],
        bindings: {},
      };
      let doc;
      try {
        doc = new DOMParser().parseFromString(text, 'application/xml');
      } catch (err) {
        return { error: 'that file could not be read as XML' };
      }
      if (!doc || doc.getElementsByTagName('parsererror').length) {
        return { error: 'that file is not valid XML' };
      }
      const root = doc.documentElement;
      // Mixxx renamed the root: 2.1 and later write MixxxControllerPreset, older
      // releases wrote MixxxMIDIPreset. Both are the same document.
      const rootName = root ? String(root.localName || root.nodeName) : '';
      if (rootName !== 'MixxxControllerPreset' && rootName !== 'MixxxMIDIPreset') {
        return { error: 'that is not a Mixxx mapping (no MixxxControllerPreset)' };
      }
      const nameEl = doc.querySelector('info > name');
      const authorEl = doc.querySelector('info > author');
      out.name = nameEl ? (nameEl.textContent || '').trim() : '';
      out.author = authorEl ? (authorEl.textContent || '').trim() : '';

      const controls = Array.prototype.slice.call(tags(doc, 'control'));
      out.controls = controls.length;
      out.outputs = tags(doc, 'output').length;
      const skip = (why) => {
        out.skipped[why] = (out.skipped[why] || 0) + 1;
      };

      controls.forEach((c) => {
        if (has(c, 'script-binding')) {
          skip('script');
          return;
        }
        const group = childText(c, 'group');
        const key = childText(c, 'key');
        const status = parseNum(childText(c, 'status'));
        const num = parseNum(childText(c, 'midino') || childText(c, 'midi'));
        if (status == null || num == null) {
          skip('no status byte');
          return;
        }
        const type = status & 0xf0;
        const channel = (status & 0x0f) + 1;
        if (type === 0xe0) {
          skip('pitch bend');
          return;
        }
        if (type !== 0x90 && type !== 0x80 && type !== 0xb0) {
          skip('not a note or CC');
          return;
        }
        const resolved = actionFor(group, key);
        if (!resolved.action) {
          const why = resolved.reason || 'no action';
          skip(why);
          if (why === 'no action' || why === 'not a deck control') {
            const label = (group || '?') + ' ' + (key || '?');
            if (out.unknown.indexOf(label) < 0) out.unknown.push(label);
          }
          return;
        }
        if (has(c, 'invert')) {
          skip('inverted');
          return;
        }
        const bkey = 'ch' + channel + ':' + (type === 0xb0 ? 'cc:' : 'note:') + num;
        // A mapping often lists note-on and note-off separately; one binding
        // covers both here, because a note-off is the release of the same note.
        if (out.bindings[bkey] || type === 0x80) {
          out.duplicates++;
          return;
        }
        out.bindings[bkey] = resolved.action;
        out.mapped++;
      });
      return out;
    },
  };
})();
