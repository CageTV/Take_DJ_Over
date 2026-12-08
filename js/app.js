/* Application: builds the console, wires every control, runs the render loop. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  // The four hardware pads walk through these pages with the Go's MODE button,
  // the same five pages the Go's manual lists for it.
  const PAD_MODES = ['hotcue', 'loop', 'fx', 'sampler', 'stems'];
  const PAD_MODE_LABEL = {
    hotcue: 'HOT CUES', loop: 'LOOPS', fx: 'PAD FX', sampler: 'SAMPLER', stems: 'STEMS+FX',
  };
  // Loops GO: three banks of four auto-loop sizes, the same 1/8-to-64-beat span
  // the Go's manual gives the page. Each bank starts where the one before it ends,
  // so stepping the bank moves a pad by one size rather than jumping the range.
  const LOOP_BANKS = [
    { name: 'SMALL', sizes: [0.125, 0.25, 0.5, 1] },
    { name: 'NORMAL', sizes: [1, 2, 4, 8] },
    { name: 'LARGE', sizes: [8, 16, 32, 64] },
  ];
  const LOOP_BANK_DEFAULT = 1;
  const loopLabel = (beats) =>
    beats === 0.125 ? '1/8' : beats === 0.25 ? '1/4' : beats === 0.5 ? '1/2' : String(beats);
  // PadFX GO, as the Go's manual lays it out: pads 1-4 are BeatGrid, Echo 1/2,
  // Phaser 16 and Flanger 8; SHIFT on the same pads gives Loop Roll 1/2, Echo
  // Out 1, BrakeStart and ScaleDown. A tap latches an effect and a press held
  // past a second applies it only while the pad is down — the manual's own rule.
  const PAD_FX = [
    {
      label: 'GRID', short: 'GRID', run: 'fx', type: 'BEATGRID', amount: 0.85, latch: true,
      title: 'BeatGrid, pattern 1 — the deck chopped on the 8th-note grid',
    },
    {
      label: 'ECHO 1/2', short: 'ECHO 1/2', run: 'fx', type: 'DELAY', amount: 0.62, division: 0.5, latch: true,
      title: 'Echo, 1/2 beat',
    },
    {
      label: 'PHASER 16', short: 'PHASER', run: 'fx', type: 'PHASER', amount: 0.8, latch: true,
      title: 'Phaser — one sweep every 16 beats',
    },
    {
      label: 'FLANGER 8', short: 'FLANGER', run: 'fx', type: 'FLANGER', amount: 0.8, latch: true,
      title: 'Flanger — one sweep every 8 beats',
    },
  ];
  const PAD_FX_SHIFT = [
    {
      label: 'ROLL 1/2', short: 'ROLL 1/2', run: 'roll', beats: 0.5, latch: true,
      title: 'Loop Roll, 1/2 beat — the deck resumes where it would have been',
    },
    {
      label: 'ECHO OUT', short: 'ECHO OUT', run: 'echoout', division: 1, latch: true,
      title: 'Echo Out, 1 beat — the repeats die away after the pad lets go',
    },
    {
      label: 'BRAKESTART', short: 'BRAKE', run: 'brake', latch: false,
      title: 'BrakeStart — the platter brakes to a stop, then spins back up',
    },
    {
      label: 'SCALEDOWN', short: 'SCALE', run: 'scale', latch: false,
      title: 'ScaleDown — the track drags down in pitch and tempo, then climbs back',
    },
  ];
  // Stems+FX, as VirtualDJ's manual lays the page out: the top row pulls vocals,
  // melody, bass and drums, the second row puts an effect on one stem only -
  // Vocal Echo, Vocal Reverb, Instrument BeatGrid and Instrument Echo. A
  // separation model cannot run over a loaded track in a page, so the stems are
  // four bands of the deck; each pad still pulls its own part of the track and
  // each effect still reaches only that part.
  const STEM_PADS = [
    { short: 'VOCALS', stem: 'vocals', title: 'the vocal presence band, 1.2 to 5 kHz' },
    { short: 'MELODY', stem: 'melody', title: 'the instrument body, 180 Hz to 1.2 kHz' },
    { short: 'BASS', stem: 'bass', title: 'everything below 180 Hz' },
    { short: 'DRUMS', stem: 'drums', title: 'the hats and cymbal top, above 5 kHz' },
  ];
  const STEM_FX = [
    {
      short: 'VOX ECHO', stem: 'vocals', type: 'DELAY', amount: 0.62, division: 0.5, latch: true,
      title: 'Vocal Echo, 1/2 beat, on the vocal band only',
    },
    {
      short: 'VOX VERB', stem: 'vocals', type: 'REVERB', amount: 0.55, latch: true,
      title: 'Vocal Reverb, on the vocal band only',
    },
    {
      short: 'INST GRID', stem: 'melody', type: 'BEATGRID', amount: 0.85, latch: true,
      title: 'Instrument BeatGrid pattern 1, on the instrument band only',
    },
    {
      short: 'INST ECHO', stem: 'melody', type: 'DELAY', amount: 0.6, division: 0.5, latch: true,
      title: 'Instrument Echo, 1/2 beat, on the instrument band only',
    },
  ];
  // VirtualDJ's MIX FX list: one effect for both decks, one knob per deck.
  const MIX_FX = [
    { id: 'none', label: 'none' },
    { id: 'filter', label: 'filter' },
    { id: 'echo', label: 'echo' },
    { id: 'reverb', label: 'reverb' },
    { id: 'roll', label: 'loop roll' },
    { id: 'noise', label: 'noise' },
    { id: 'echoout', label: 'echo out' },
  ];

  // VirtualDJ's three EQ modes, played on the same three knobs (top to bottom).
  const EQ_MODES = {
    classic: {
      name: 'Disabled',
      blurb: 'traditional frequency-only EQs',
      bands: { high: 'HIGH', mid: 'MID', low: 'LOW' },
    },
    ezremix: {
      name: 'EZRemix',
      blurb: 'simple and playful for cool remixes',
      bands: { high: 'VOCAL', mid: 'INSTRU', low: 'BEAT' },
    },
    modern: {
      name: 'ModernEQ',
      blurb: 'drop-in EQ replacement for experienced DJs',
      bands: { high: 'HIHAT', mid: 'MEL/VOX', low: 'KICK' },
    },
  };

  // The Go's FADE FX button arms these: the deck the crossfader is leaving takes
  // the effect, deeper the further the fader has gone from it.
  // depth keeps each one inside the headroom of the track it is washing: a
  // delay at full feedback stacks its own repeats and would drive the master
  // limiter three times over, so it tops out lower than the others.
  const FADE_FX = [
    { label: 'ECHO', type: 'DELAY', division: 0.5, depth: 0.6 },
    { label: 'REVERB', type: 'REVERB', division: 0.5, depth: 0.8 },
    { label: 'FLANGER', type: 'FLANGER', division: 0.5, depth: 0.85 },
    { label: 'CRUSH', type: 'CRUSH', division: 0.5, depth: 0.85 },
  ];

  class App {
    constructor() {
      this.engine = new DJ.AudioEngine();
      this.decks = {};
      this.crossfaderValue = 0.5;
      this.xfCurve = 'smooth';
      this.activeDeck = 'A';
      this.quantize = true;
      this.recording = false;
      this.midiTargets = {};
      this.midiLearnMode = false;
      this._lastText = 0;
      this._pickerTarget = null;
      this._outputCount = 0;
      this._devTimer = 0;
      this.filterLowMode = false;
      this.fadeFxOn = false;
      this.fadeFxType = 'ECHO';
      this._fadeDeck = null;
      this._xfPrev = 0.5;
    }

    /* ------------------------------------------------------------- boot */

    async init() {
      try {
        await this.engine.init();
        this.restoreMainDevice();
      } catch (err) {
        console.error('[app] engine init failed', err);
        U.toast('Audio engine failed: ' + err.message, 'bad');
        return;
      }

      this.decks.A = new DJ.Deck(this, 'A');
      this.decks.B = new DJ.Deck(this, 'B');
      this.buildDeck('A');
      this.buildDeck('B');
      this.buildMixer();
      this.buildTopbar();

      this.library = new DJ.Library(this);
      this.library.mount(document.getElementById('library'));
      this.sampler = new DJ.Sampler(this);
      this.sampler.mount(document.getElementById('pane-pads'));
      this.video = new DJ.VideoEngine(this);
      this.video.mount(document.getElementById('pane-video'));
      this.synth = new DJ.SynthPanel(this);
      this.synth.mount(document.getElementById('pane-synth'));
      this.studio = new DJ.Studio(this);
      this.studioUI = new DJ.StudioUI(this, this.studio);
      this.studioUI.mount(document.getElementById('studio'));
      const studioBtn = document.getElementById('btn-studio');
      if (studioBtn) studioBtn.addEventListener('click', () => this.studioUI.open());
      this.vstudioUI = new DJ.VideoStudioUI(this);
      this.vstudioUI.mount(document.getElementById('vstudio'));
      const vsBtn = document.getElementById('btn-vstudio');
      if (vsBtn) vsBtn.addEventListener('click', () => this.vstudioUI.open());
      this.buildPanes();
      this.stems = new DJ.StemService(this);
      this.midi = new DJ.MIDI(this);
      this.wireMidiLedFeedback();
      this.midi.ensureAccess();

      this.buildFileInput();
      this.buildFolderInput();
      this.bindGlobal();

      this.setCrossfader(0.5);
      ['A', 'B'].forEach((id) => {
        const deck = this.decks[id];
        deck.ui.channel.set(0.85, true);
        deck.setChannel(0.85);
        deck.setTrim(0.85);
        deck.setFilter(0);
        deck.setEQ('low', 0.5);
        deck.setEQ('mid', 0.5);
        deck.setEQ('high', 0.5);
      });
      this.setActiveDeck('A');
      this.updateAudioState();
      this.reportAudioOutputs();
      this.watchAudioOutputs();
      setInterval(() => this.updateAudioState(), 1500);
      // The Mixtrack Go's lights follow the console (midi.updateLeds), on a timer
      // of their own so they keep up while the window is hidden.
      setInterval(() => {
        if (this.midi) this.midi.updateLeds();
      }, 80);
      this.startFrameLoop();
      // Held back until the intro has cleared, or nobody reads it.
      setTimeout(() => U.toast('Console ready — press DEMO in the library to load two test tracks', 'ok'), 3200);
    }

    // The controls that make a console playable, in the order a DJ meets them.
    // Everything else — loop pads, FX pads, stems, sampler — only appears in the
    // long list, because a shortlist is what LEARN is for.
    midiEssentials() {
      const perDeck = ['play', 'cue', 'sync', 'pfl', 'channel', 'filter', 'pitch', 'jog'];
      const out = [];
      perDeck.forEach((a) => {
        out.push('deck:A:' + a, 'deck:B:' + a);
      });
      out.push('app:crossfader', 'app:master', 'app:cuelevel', 'app:browse', 'app:load:A', 'app:load:B');
      for (let i = 0; i < 4; i++) out.push('deck:A:hotcue:' + i, 'deck:B:hotcue:' + i);
      const all = this.midiTargets || {};
      return out.filter((a) => typeof all[a] === 'function');
    }

    // An imported controller declares its own lights, so every action fires the
    // LED that belongs to it — not only a hotcue, which is what used to be wired.
    // Actions with no light in the map are left alone.
    wireMidiLedFeedback() {
      if (this._ledWired) return;
      this._ledWired = true;
      Object.keys(this.midiTargets).forEach((action) => {
        const fn = this.midiTargets[action];
        if (typeof fn !== 'function') return;
        this.midiTargets[action] = (v, ...rest) => {
          const result = fn(v, ...rest);
          if (this.midi.hasLed(action) && !(typeof v === 'number' && v < 0.5)) this.midi.feedbackFor(action);
          return result;
        };
      });
    }

    /* -------------------------------------------------------- deck build */

    deckTemplate(id) {
      return (
        '<div class="deck" data-deck="' + id + '">' +
        '<header class="deck-head">' +
        '<div class="deck-id">' + id + '</div>' +
        '<div class="deck-title-col">' +
        '<div class="deck-title empty" data-ref="title">no track loaded</div>' +
        '<div class="deck-sub">' +
        '<span class="val" data-ref="bpm">---</span><span>BPM</span>' +
        '<span class="sep">·</span><span data-ref="key">—</span>' +
        '<span class="sep">·</span><span data-ref="pitch">0.0%</span>' +
        '<span class="sep">·</span><span data-ref="state">EMPTY</span>' +
        '</div></div>' +
        '<div class="deck-clock">' +
        '<div class="clock-main" data-ref="time">0:00.0</div>' +
        '<div class="clock-sub" data-ref="remain">-0:00</div>' +
        '</div>' +
        '<button class="tbtn small" data-act="load" data-midi="deck:' + id + ':loadsel">LOAD</button>' +
        '</header>' +

        '<div class="waves">' +
        '<canvas class="wave-overview" data-ref="waveOverview"></canvas>' +
        '<canvas class="wave-zoom" data-ref="waveZoom"></canvas>' +
        '</div>' +

        '<div class="deck-body">' +
        '<div class="deck-left">' +
        '<div class="jog-row">' +
        '<div class="jog" data-act="jog"><div class="jog-ring"></div><div class="jog-core">SCRATCH</div>' +
        '<div class="jog-mark" data-ref="jogMark"></div></div>' +
        '<div class="transport">' +
        '<div class="transport-row">' +
        '<button class="play" data-act="play" data-midi="deck:' + id + ':play" title="Play / pause">▶</button>' +
        '<button class="tbtn" data-act="cue" data-midi="deck:' + id + ':cue" title="Set / return to cue">CUE</button>' +
        '<button class="tbtn" data-act="sync" data-midi="deck:' + id + ':sync" title="Beat-match to the other deck">SYNC</button>' +
        '</div>' +
        '<div class="transport-row">' +
        '<button class="tbtn small" data-act="benddn" title="Pitch bend down">BEND −</button>' +
        '<button class="tbtn small" data-act="bendup" title="Pitch bend up">BEND +</button>' +
        '<button class="tbtn small" data-act="keylock" title="Master tempo (keylock)">KEY</button>' +
        '</div>' +
        '<div class="transport-row">' +
        '<button class="tbtn small" data-act="bpmhalf" title="Halve the BPM">÷2</button>' +
        '<button class="tbtn small" data-act="tap" title="Tap tempo">TAP</button>' +
        '<button class="tbtn small" data-act="bpmdbl" title="Double the BPM">×2</button>' +
        '</div>' +
        '</div></div>' +

        '<div class="pads" data-ref="pads"></div>' +

        '<div class="loops">' +
        '<span class="lbl">LOOP</span>' +
        '<div class="grp">' +
        '<button data-loop="0.25">1/4</button><button data-loop="0.5">1/2</button>' +
        '<button data-loop="1">1</button><button data-loop="2">2</button>' +
        '<button data-loop="4">4</button><button data-loop="8">8</button>' +
        '</div>' +
        '<button data-act="loopin">IN</button><button data-act="loopout">OUT</button>' +
        '<button data-act="loopexit">EXIT</button>' +
        '<button data-act="loophalf">½</button><button data-act="loopdbl">×2</button>' +
        '</div>' +

        '<div class="loops">' +
        '<span class="lbl">GRID</span>' +
        '<button data-act="griddn">◄</button><button data-act="gridup">►</button>' +
        '<span class="lbl" style="margin-left:6px">QUANT</span>' +
        '<button class="on" data-act="quant">ON</button>' +
        '<span class="grow"></span>' +
        '<button data-act="padmode" title="What the four pads on the controller do — tap MODE on the board to change it, double-tap for hot cues 5-8">PADS</button>' +
        '<span class="ai-badge" data-ref="aistems"></span>' +
        '<button data-act="acap" data-midi="deck:' + id + ':acapella" title="ACAPELLA — the vocal band of the centre channel; the music around it is cut">ACAP</button>' +
        '<button data-act="inst" data-midi="deck:' + id + ':instrumental" title="INSTRUMENTAL — the vocal is cancelled and the music kept, bottom end included">INST</button>' +
        '<button data-act="eject">EJECT</button>' +
        '</div>' +
        '</div>' +

        '<aside class="deck-right">' +
        '<div class="pitch-block">' +
        '<div class="pitch-fader" data-ref="pitchFader"></div>' +
        '<div class="pitch-side">' +
        '<div class="pitch-read" data-ref="pitchRead">0.0%</div>' +
        '<div class="range-btns">' +
        '<button class="range-btn on" data-range="8">±8</button>' +
        '<button class="range-btn" data-range="16">±16</button>' +
        '<button class="range-btn" data-range="50">±50</button>' +
        '</div></div></div>' +
        '<div class="knob-grid" data-ref="knobs"></div>' +
        '<div class="fx-box">' +
        '<div class="fx-head"><span class="lbl">FX</span><select data-ref="fxType"></select></div>' +
        '<div class="fx-body"><div data-ref="fxKnob"></div>' +
        '<select data-ref="fxDiv"></select>' +
        '<button class="tbtn" data-act="fxon">OFF</button></div>' +
        '</div>' +
        '</aside>' +
        '</div></div>'
      );
    }

    buildDeck(id) {
      const deck = this.decks[id];
      const slot = document.getElementById('deck-slot-' + id.toLowerCase());
      slot.innerHTML = this.deckTemplate(id);
      const el = slot.querySelector('.deck');
      const q = (sel) => el.querySelector(sel);

      deck.ui = {};
      deck.view = {
        el,
        title: q('[data-ref="title"]'),
        bpm: q('[data-ref="bpm"]'),
        key: q('[data-ref="key"]'),
        pitch: q('[data-ref="pitch"]'),
        state: q('[data-ref="state"]'),
        time: q('[data-ref="time"]'),
        remain: q('[data-ref="remain"]'),
        play: q('[data-act="play"]'),
        jog: q('[data-act="jog"]'),
        jogMark: q('[data-ref="jogMark"]'),
        exitBtn: q('[data-act="loopexit"]'),
        loopBtns: U.$$('[data-loop]', el),
        rangeBtns: U.$$('[data-range]', el),
        pitchRead: q('[data-ref="pitchRead"]'),
        pads: [],
      };

      this.createKnobs(deck);
      this.createPitchFader(deck);
      this.createFx(deck);
      this.createPads(deck);
      this.bindDeckMidi(deck);
      this.createWaves(deck);
      this.bindDeckEvents(deck);
    }

    createKnobs(deck) {
      const host = deck.view.el.querySelector('[data-ref="knobs"]');
      const add = (label, opts, action, apply) => {
        const knob = new DJ.Knob(Object.assign({ label, midi: action, size: 42, onChange: apply }, opts));
        host.appendChild(knob.el);
        this.midiTargets[action] = (v01) => knob.set(knob.min + v01 * (knob.max - knob.min));
        return knob;
      };
      const p = 'deck:' + deck.id + ':';
      // An EQ knob reads out what it is doing: the band name at the detent, then
      // the dB it is cutting or boosting, and a hard kill at the bottom.
      const eqFormat = (band) => (v) => {
        const name = this.eqLabel(band);
        const db = DJ.Deck.eqDb(v);
        if (!isFinite(db)) return name + ' −∞';
        const r = Math.round(db);
        return r === 0 ? name : name + (r > 0 ? ' +' : ' ') + r;
      };
      const eqKnob = (band, label, action) =>
        add(label, { min: 0, max: 1, value: 0.5, default: 0.5, format: eqFormat(band) }, p + action, (v) =>
          deck.setEQ(band, v)
        );
      deck.ui.trim = add('TRIM', { min: 0, max: 1, value: 0.85, default: 0.85 }, p + 'trim', (v) => deck.setTrim(v));
      deck.ui.filter = add('FILTER', { min: -1, max: 1, value: 0, default: 0, bipolar: true }, p + 'filter', (v) => deck.setFilter(v));
      deck.ui.high = eqKnob('high', 'HIGH', 'eqhigh');
      deck.ui.mid = eqKnob('mid', 'MID', 'eqmid');
      deck.ui.low = eqKnob('low', 'LOW', 'eqlow');
      // A double-click is the mixer detent: 0 dB and no kill. A right-click kills
      // the band, VirtualDJ's own shortcut for the same job.
      [['high', deck.ui.high], ['mid', deck.ui.mid], ['low', deck.ui.low]].forEach((pair) => {
        const band = pair[0];
        const knob = pair[1];
        knob.el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.eqKill(deck, band);
        });
        knob.el.addEventListener('dblclick', () => this.resetEQBand(deck, band));
      });
      // The Go has one knob per deck and it is the FILTER until SHIFT + LOAD 1
      // switches both decks to Low EQ, so the physical knob goes where it points.
      this.midiTargets[p + 'filter'] = (v) => this.hardwareKnob(deck, v);
    }

    createPitchFader(deck) {
      const host = deck.view.el.querySelector('[data-ref="pitchFader"]');
      deck.ui.pitchFader = new DJ.Fader({
        min: -1,
        max: 1,
        value: 0,
        default: 0,
        snap: 0.05,
        midi: 'deck:' + deck.id + ':pitch',
        onChange: (v) => deck.setPitchPct(v * deck.pitchRange),
      });
      host.appendChild(deck.ui.pitchFader.el);
      this.midiTargets['deck:' + deck.id + ':pitch'] = (v01) => {
        deck.ui.pitchFader.set(v01 * 2 - 1);
      };
    }

    createFx(deck) {
      const el = deck.view.el;
      const typeSel = el.querySelector('[data-ref="fxType"]');
      typeSel.innerHTML = DJ.FXUnit.TYPES.map((t) => '<option value="' + t + '">' + t + '</option>').join('');
      typeSel.value = 'NONE';
      typeSel.addEventListener('change', () => {
        this.padFxReset(deck);
        clearInterval(deck._fxTail);
        deck._fxTail = null;
        deck.fx.setType(typeSel.value);
        deck.fxEnabled = typeSel.value !== 'NONE';
        deck.fxType = typeSel.value;
        deck.fx.setAmount(deck.fxEnabled ? deck.fxAmount : 0);
        this.syncFxButton(deck);
        deck._padSig = null;
      });

      const divSel = el.querySelector('[data-ref="fxDiv"]');
      const divs = [
        ['1/4', 0.25],
        ['3/8', 0.375],
        ['1/2', 0.5],
        ['3/4', 0.75],
        ['1/1', 1],
      ];
      divSel.innerHTML = divs.map((d) => '<option value="' + d[1] + '">' + d[0] + '</option>').join('');
      divSel.value = '0.5';
      divSel.addEventListener('change', () => deck.fx.setDivision(parseFloat(divSel.value)));

      const knobHost = el.querySelector('[data-ref="fxKnob"]');
      deck.fxAmount = 0.5;
      deck.fxEnabled = false;
      deck.ui.fx = new DJ.Knob({
        label: 'DEPTH',
        size: 40,
        min: 0,
        max: 1,
        value: 0.5,
        default: 0.5,
        midi: 'deck:' + deck.id + ':fx',
        onChange: (v) => {
          deck.fxAmount = v;
          if (deck.fxEnabled) deck.fx.setAmount(v);
        },
      });
      knobHost.appendChild(deck.ui.fx.el);
      this.midiTargets['deck:' + deck.id + ':fx'] = (v01) => deck.ui.fx.set(v01);
    }

    syncFxButton(deck) {
      const btn = deck.view.el.querySelector('[data-act="fxon"]');
      btn.classList.toggle('on', !!deck.fxEnabled);
      btn.textContent = deck.fxEnabled ? 'ON' : 'OFF';
    }

    createPads(deck) {
      const host = deck.view.el.querySelector('[data-ref="pads"]');
      for (let i = 0; i < 8; i++) {
        const btn = U.h(
          '<button class="pad" data-cue="' + i + '" style="--pc:' + DJ.PAD_COLORS[i] + '" data-midi="deck:' + deck.id + ':hotcue:' + i + '">' +
            '<span class="pad-i">' + (i + 1) + '</span><span class="pad-t">—</span></button>'
        );
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (deck.padMode === 'loop') {
            if (i < 4) deck.loopBeats(LOOP_BANKS[deck.loopBank == null ? LOOP_BANK_DEFAULT : deck.loopBank].sizes[i]);
            else if (i < 7) this.setLoopBank(deck, i - 4);
            else deck.exitLoop();
            btn.classList.add('hit');
            setTimeout(() => btn.classList.remove('hit'), 110);
            return;
          }
          if (deck.padMode === 'fx') {
            const shifted = i >= 4;
            const j = i % 4;
            const spec = (shifted ? PAD_FX_SHIFT : PAD_FX)[j];
            if (!spec) return;
            if (deck.padFx && deck.padFx.key === (shifted ? 's' : 'm') + j) {
              this.padFxOff(deck, true);
            } else {
              this.padFxDown(deck, j, shifted);
              // A click is a tap, never a hold; a one-shot pad runs its own cycle.
              if (spec.latch) this.padFxUp(deck, j, shifted);
              else setTimeout(() => this.padFxUp(deck, j, shifted), 450);
            }
            btn.classList.add('hit');
            setTimeout(() => btn.classList.remove('hit'), 110);
            return;
          }
          if (deck.padMode === 'stems') {
            if (i < 4) this.stemPad(deck, i);
            else this.stemFxTap(deck, i - 4);
            btn.classList.add('hit');
            setTimeout(() => btn.classList.remove('hit'), 110);
            return;
          }
          if (e.shiftKey) deck.clearHotcue(i);
          else {
            deck.triggerHotcue(i);
            this.midi.feedbackFor('deck:' + deck.id + ':hotcue:' + i);
            btn.classList.add('hit');
            setTimeout(() => btn.classList.remove('hit'), 110);
          }
        });
        host.appendChild(btn);
        deck.view.pads.push(btn);
        this.midiTargets['deck:' + deck.id + ':hotcue:' + i] = (v) => {
          if (v > 0.5) deck.triggerHotcue(i);
        };
      }
    }

    /* Transport, pad-shift and jog bindings for one deck. Buttons act on press
       only, so a pad or button release never re-triggers the action. */
    bindDeckMidi(deck) {
      const p = 'deck:' + deck.id + ':';
      const press = (fn) => (v) => {
        if (v > 0.5) fn();
      };
      this.midiTargets[p + 'play'] = press(() => deck.toggle());
      this.midiTargets[p + 'cue'] = press(() => this.cuePressed(deck));
      this.midiTargets[p + 'sync'] = press(() => deck.syncTo(this.other(deck)));
      // MODE reports a press only (no release), so a hold cannot be told apart
      // from a tap; a quick double tap flips to hot cues 5-8 instead.
      this.midiTargets[p + 'padmode'] = (v) => {
        if (v > 0.5) this.pressPadMode(deck);
      };
      // The pads re-bind with the page they are showing.
      deck.loopBank = deck.loopBank == null ? LOOP_BANK_DEFAULT : deck.loopBank;
      for (let i = 0; i < LOOP_BANKS.length; i++) {
        this.midiTargets[p + 'loopbank:' + i] = press(() => this.setLoopBank(deck, i));
      }
      for (let i = 0; i < 4; i++) {
        this.midiTargets[p + 'looppad:' + i] = press(() => deck.loopBeats(LOOP_BANKS[deck.loopBank].sizes[i]));
        // PadFX needs the release too: a tap latches, a held pad lets go.
        this.midiTargets[p + 'fxpad:' + i] = (v) =>
          v > 0.5 ? this.padFxDown(deck, i, false) : this.padFxUp(deck, i, false);
        this.midiTargets[p + 'fxsh:' + i] = (v) =>
          v > 0.5 ? this.padFxDown(deck, i, true) : this.padFxUp(deck, i, true);
        this.midiTargets[p + 'samplepad:' + i] = press(() => this.sampler && this.sampler.togglePad(i));
        this.midiTargets[p + 'samplestop:' + i] = press(() => this.sampler && this.sampler.stopPad(i, 0.04));
        this.midiTargets[p + 'stempad:' + i] = press(() => this.stemPad(deck, i));
        // Stems+FX needs the release too: a tap latches the effect, a held pad lets go.
        this.midiTargets[p + 'stemfx:' + i] = (v) =>
          v > 0.5 ? this.stemFxDown(deck, i) : this.stemFxUp(deck, i);
      }
      this.midiTargets[p + 'loopexit'] = press(() => deck.exitLoop());
      this.midiTargets[p + 'fxoff'] = press(() => this.clearDeckFx(deck));
      deck.padMode = deck.padMode || 'hotcue';
      deck.midiPadBank = deck.midiPadBank || 0;
      this.syncPadModeChip(deck);
      this.midiTargets[p + 'restart'] = press(() => this.restartFromCue(deck));
      this.midiTargets[p + 'pitchreset'] = press(() => deck.resetPitch());
      // SHIFT + CUE: back to the very start of the track, not to the cue point.
      this.midiTargets[p + 'cuego'] = press(() => { if (deck.loaded) deck.seek(0); });
      this.midiTargets[p + 'pfl'] = press(() => this.togglePfl(deck));
      // The Go's ACAPELLA and INSTRUMENTAL buttons: isolate or cancel the vocal.
      this.midiTargets[p + 'acapella'] = press(() => deck.toggleStem('acapella'));
      this.midiTargets[p + 'instrumental'] = press(() => deck.toggleStem('instrumental'));
      this.midiTargets[p + 'loadsel'] = press(() => this.loadSelected(deck.id));
      for (let i = 0; i < 8; i++) {
        this.midiTargets[p + 'hotcueclear:' + i] = press(() => deck.clearHotcue(i));
      }
      // Jog touch sensor: press grabs the platter, release lets it go. With
      // vinyl mode off the platter is not grabbable, as on the hardware.
      this.midiTargets[p + 'jogtouch'] = (v) => (v > 0.5 ? this.grabPlatter(deck) : this.releasePlatter(deck));
      // Jog wheel: while the platter is held it scratches, otherwise it bends the
      // tempo on a playing deck and steps the playhead on a stopped one. Vinyl
      // mode off makes it bend only, so it can never knock a mix off its grid.
      this.midiTargets[p + 'jog'] = (step) => {
        if (!deck.loaded) return;
        if (deck.vinylMode && deck.scratching) {
          deck.scratchBy(step * 0.02);
          return;
        }
        if (deck.vinylMode && !deck.playing) {
          deck.seekBeats(step * 0.05);
          return;
        }
        deck.bend(step > 0 ? 1 : -1);
      };
    }

    /* ----------------------------------------------------------- pad pages */

    pressPadMode(deck) {
      const now = performance.now();
      if (deck._modeAt && now - deck._modeAt < 420) {
        deck._modeAt = 0;
        this.stepPadMode(deck, -1, true); // undo the single tap's move
        this.flipPadBank(deck);
        return;
      }
      deck._modeAt = now;
      this.stepPadMode(deck, 1);
    }

    stepPadMode(deck, dir, silent) {
      const i = PAD_MODES.indexOf(deck.padMode || 'hotcue');
      deck.padMode = PAD_MODES[(i + dir + PAD_MODES.length) % PAD_MODES.length];
      if (deck.padMode !== 'hotcue') deck.midiPadBank = 0;
      this.configureMidiPads(deck);
      if (!silent) U.toast('Deck ' + deck.id + ' pads → ' + PAD_MODE_LABEL[deck.padMode], 'ok');
    }

    flipPadBank(deck) {
      deck.padMode = 'hotcue';
      deck.midiPadBank = deck.midiPadBank ? 0 : 1;
      this.configureMidiPads(deck);
      const b = deck.midiPadBank;
      U.toast('Deck ' + deck.id + ' pads → hot cues ' + (b * 4 + 1) + '–' + (b * 4 + 4), 'ok');
    }

    // Binds the four pads and their shift row to whichever page is showing.
    configureMidiPads(deck) {
      if (!this.midi) return;
      const ch = deck.id === 'A' ? 5 : 6;
      const bank = deck.midiPadBank || 0;
      const mode = deck.padMode || 'hotcue';
      const p = 'deck:' + deck.id + ':';
      for (let i = 0; i < 4; i++) {
        const pad = 'ch' + ch + ':note:' + (20 + i);
        const shift = 'ch' + ch + ':note:' + (28 + i);
        if (mode === 'loop') {
          this.midi.map[pad] = p + 'looppad:' + i;
          // SHIFT + pad 1/2/3 picks the Loop Size Bank; the fourth leaves the loop.
          this.midi.map[shift] = i < LOOP_BANKS.length ? p + 'loopbank:' + i : p + 'loopexit';
        } else if (mode === 'fx') {
          this.midi.map[pad] = p + 'fxpad:' + i;
          // SHIFT + the same pad is the page's second row.
          this.midi.map[shift] = p + 'fxsh:' + i;
        } else if (mode === 'sampler') {
          this.midi.map[pad] = p + 'samplepad:' + i;
          this.midi.map[shift] = p + 'samplestop:' + i;
        } else if (mode === 'stems') {
          this.midi.map[pad] = p + 'stempad:' + i;
          // SHIFT + the same pad is the page's FX row.
          this.midi.map[shift] = p + 'stemfx:' + i;
        } else {
          this.midi.map[pad] = p + 'hotcue:' + (bank * 4 + i);
          this.midi.map[shift] = p + 'hotcueclear:' + (bank * 4 + i);
        }
      }
      U.store.set('midiMap', this.midi.map);
      this.syncPadModeChip(deck);
    }

    syncPadModeChip(deck) {
      const el = deck.view && deck.view.el.querySelector('[data-act="padmode"]');
      if (!el) return;
      const mode = deck.padMode || 'hotcue';
      const bank = deck.midiPadBank || 0;
      el.textContent = mode === 'hotcue' ? 'CUES ' + (bank * 4 + 1) + '-' + (bank * 4 + 4) : PAD_MODE_LABEL[mode];
      el.classList.toggle('on', mode !== 'hotcue');
    }

    /* Loops GO: the three banks the Go's manual describes. The bank chip under
       the deck and SHIFT + pads 1-3 on the board both land here, so the four pads
       always fire the sizes the pad grid is showing. */
    setLoopBank(deck, i) {
      deck.loopBank = ((i % LOOP_BANKS.length) + LOOP_BANKS.length) % LOOP_BANKS.length;
      this.configureMidiPads(deck);
      const b = LOOP_BANKS[deck.loopBank];
      U.toast('Deck ' + deck.id + ' loops → ' + b.name + ' · ' + b.sizes.map(loopLabel).join(' '), 'ok');
    }

    /* ------------------------------------------------------------- PadFX GO */

    // Which pad is lit: the one being pressed, or the one whose effect is still
    // latched after a tap.
    padFxActive(deck, i, shifted) {
      const st = deck.padFx;
      if (st && st.key === (shifted ? 's' : 'm') + i) return true;
      const spec = (shifted ? PAD_FX_SHIFT : PAD_FX)[i];
      return !!(spec && spec.run === 'fx' && !st && deck.fxEnabled && deck.fxType === spec.type);
    }

    padFxDown(deck, i, shifted) {
      const spec = (shifted ? PAD_FX_SHIFT : PAD_FX)[i];
      if (!spec || !deck.loaded) return;
      const key = (shifted ? 's' : 'm') + i;
      const cur = deck.padFx;
      if (cur && cur.key === key && cur.latched) {
        this.padFxOff(deck, true);
        return;
      }
      if (cur) this.padFxOff(deck, false);
      const st = { key, spec, holding: false, latched: false, timer: 0 };
      deck.padFx = st;
      deck._padSig = null;
      this.padFxEngage(deck, spec);
      // Past a second the pad is being held, and the effect will let go with it.
      st.timer = setTimeout(() => {
        if (deck.padFx === st) st.holding = true;
      }, 1000);
      U.report('padfx: deck ' + deck.id + ' ' + spec.label + ' down');
    }

    padFxUp(deck, i, shifted) {
      const st = deck.padFx;
      if (!st || st.key !== ((shifted ? 's' : 'm') + i)) return;
      clearTimeout(st.timer);
      // A held pad lets go; a tap leaves a latchable effect running.
      if (st.holding || !st.spec.latch) this.padFxOff(deck, true);
      else {
        st.latched = true;
        deck._padSig = null;
      }
    }

    padFxEngage(deck, spec) {
      if (spec.run === 'fx') {
        this.setDeckFx(deck, spec.type, { amount: spec.amount, division: spec.division });
        U.toast('Deck ' + deck.id + ' FX → ' + spec.label, 'ok');
        return;
      }
      if (spec.run === 'echoout') {
        this.setDeckFx(deck, 'DELAY', { amount: 0.8, division: spec.division });
        U.toast('Deck ' + deck.id + ' FX → ' + spec.label, 'ok');
        return;
      }
      if (spec.run === 'roll') {
        deck.startLoopRoll(spec.beats);
        return;
      }
      if (spec.run === 'brake') {
        deck.rampFxRate(0.0625, 0.9);
        return;
      }
      if (spec.run === 'scale') deck.rampFxRate(0.62, 0.5);
    }

    padFxOff(deck, released) {
      const st = deck.padFx;
      if (!st) return;
      clearTimeout(st.timer);
      deck.padFx = null;
      deck._padSig = null;
      const spec = st.spec;
      if (spec.run === 'roll') {
        deck.endLoopRoll();
        return;
      }
      if (spec.run === 'brake') {
        deck.rampFxRate(1, 0.4);
        return;
      }
      if (spec.run === 'scale') {
        deck.rampFxRate(1, 0.28);
        return;
      }
      // An echo keeps feeding back as the pad lets go, then dries up.
      if (spec.run === 'echoout') {
        this.fxTail(deck, 1.3);
        return;
      }
      if (spec.run === 'fx' && released && spec.type === 'DELAY') {
        this.fxTail(deck, 0.5);
        return;
      }
      this.setDeckFx(deck, 'NONE');
    }

    // VirtualDJ's Echo Out: the repeats thin away because the depth is also the
    // feedback, so fading it to nothing leaves the deck dry.
    fxTail(deck, seconds) {
      clearInterval(deck._fxTail);
      const from = deck.fxAmount;
      const t0 = performance.now();
      deck._fxTail = setInterval(() => {
        const k = Math.min(1, (performance.now() - t0) / (seconds * 1000));
        deck.fx.setAmount(from * (1 - k));
        if (k >= 1) {
          clearInterval(deck._fxTail);
          deck._fxTail = null;
          this.setDeckFx(deck, 'NONE');
        }
      }, 40);
    }

    // Changing the FX anywhere but the pads has to take the pads' state with it,
    // or a rolling loop or a brake would be left with nothing to release it.
    padFxReset(deck) {
      const st = deck.padFx;
      if (!st) return;
      clearTimeout(st.timer);
      deck.padFx = null;
      deck._padSig = null;
      if (st.spec.run === 'roll') deck.endLoopRoll();
      if (st.spec.run === 'brake' || st.spec.run === 'scale') deck.rampFxRate(1, 0.2);
    }

    clearDeckFx(deck) {
      this.padFxReset(deck);
      clearInterval(deck._fxTail);
      deck._fxTail = null;
      this.setDeckFx(deck, 'NONE');
    }

    /* ------------------------------------------------------------ Stems+FX */

    stemMuted(deck, i) {
      const spec = STEM_PADS[i];
      return !!(spec && deck.stemMutes && deck.stemMutes[spec.stem]);
    }

    // VirtualDJ's Stems page removes a stem with one press. The Go has no spare
    // shift on this page (SHIFT is the FX row), so a pad is the pull itself and
    // the deck's ACAPELLA / INSTRUMENTAL buttons stay the isolate path.
    stemPad(deck, i) {
      const spec = STEM_PADS[i];
      if (!spec || !deck.loaded) return;
      const wasMuted = this.stemMuted(deck, i);
      deck.toggleStemMute(spec.stem);
      deck._padSig = null;
      U.toast('Deck ' + deck.id + ': ' + spec.short + (wasMuted ? ' back in' : ' pulled out'), 'ok');
      U.report('stems: deck ' + deck.id + ' ' + spec.stem + (wasMuted ? ' on' : ' off'));
    }

    stemFxActive(deck, i) {
      const spec = STEM_FX[i];
      if (!spec) return false;
      const st = deck.stemFxPad;
      if (st && st.key === i) return true;
      const fx = deck.stemFxOf(spec.stem);
      return !!(fx && !st && fx.type === spec.type && fx.amount > 0.001);
    }

    stemFxDown(deck, i) {
      const spec = STEM_FX[i];
      if (!spec || !deck.loaded) return;
      const cur = deck.stemFxPad;
      if (cur && cur.key === i && cur.latched) {
        this.stemFxOff(deck, true);
        return;
      }
      if (cur) this.stemFxOff(deck, false);
      const st = { key: i, spec, holding: false, latched: false, timer: 0 };
      deck.stemFxPad = st;
      deck._padSig = null;
      this.stemFxEngage(deck, spec);
      // The same rule as PadFX GO: held past a second, the effect lets go with
      // the pad instead of latching.
      st.timer = setTimeout(() => {
        if (deck.stemFxPad === st) st.holding = true;
      }, 1000);
      U.report('stemfx: deck ' + deck.id + ' ' + spec.short + ' down');
    }

    stemFxUp(deck, i) {
      const st = deck.stemFxPad;
      if (!st || st.key !== i) return;
      clearTimeout(st.timer);
      if (st.holding) this.stemFxOff(deck, true);
      else {
        st.latched = true;
        deck._padSig = null;
      }
    }

    // A click on screen is a tap, never a hold: there is no release to wait for.
    stemFxTap(deck, i) {
      const st = deck.stemFxPad;
      if (st && st.key === i && st.latched) {
        this.stemFxOff(deck, true);
        return;
      }
      this.stemFxDown(deck, i);
      if (deck.stemFxPad && deck.stemFxPad.key === i) this.stemFxUp(deck, i);
    }

    stemFxEngage(deck, spec) {
      deck.setStemFx(spec.stem, spec.type, { amount: spec.amount, division: spec.division });
      U.toast('Deck ' + deck.id + ' - ' + spec.short, 'ok');
    }

    stemFxOff(deck, released) {
      const st = deck.stemFxPad;
      if (!st) return;
      clearTimeout(st.timer);
      deck.stemFxPad = null;
      deck._padSig = null;
      const spec = st.spec;
      // A delay keeps feeding back as the pad lets go, then dries up.
      if (released && spec.type === 'DELAY') {
        this.stemFxTail(deck, spec.stem, 0.6);
        return;
      }
      deck.setStemFx(spec.stem, 'NONE');
    }

    stemFxTail(deck, stem, seconds) {
      const key = '_stemTail_' + stem;
      clearInterval(deck[key]);
      const unit = deck.stemFxOf(stem);
      const from = unit ? unit.amount : 0;
      const t0 = performance.now();
      deck[key] = setInterval(() => {
        const k = Math.min(1, (performance.now() - t0) / (seconds * 1000));
        const fx = deck.stemFxOf(stem);
        if (fx) fx.setAmount(from * (1 - k));
        if (k >= 1) {
          clearInterval(deck[key]);
          deck[key] = null;
          deck.setStemFx(stem, 'NONE');
        }
      }, 40);
    }

    setDeckFx(deck, type, opts) {
      opts = opts || {};
      const el = deck.view.el;
      const sel = el.querySelector('[data-ref="fxType"]');
      if (sel) sel.value = type;
      deck.fx.setType(type);
      if (opts.division != null) {
        deck.fx.setDivision(opts.division);
        const divSel = el.querySelector('[data-ref="fxDiv"]');
        if (divSel) {
          const opt = Array.prototype.find.call(divSel.options, (o) => Math.abs(parseFloat(o.value) - opts.division) < 0.001);
          if (opt) divSel.value = opt.value;
        }
      }
      if (opts.amount != null && deck.ui && deck.ui.fx) deck.ui.fx.set(opts.amount);
      deck.fxType = type;
      deck.fxEnabled = type !== 'NONE';
      if (opts.amount != null) deck.fxAmount = opts.amount;
      deck.fx.setAmount(deck.fxEnabled ? deck.fxAmount : 0);
      this.syncFxButton(deck);
      deck._padSig = null;
    }

    /* -------------------------------------------------------------- filter/low */

    // The Mixtrack Go has a single knob per deck, Filter by default; SHIFT + LOAD 1
    // switches both decks to the LOW EQ band, exactly as its manual describes. The
    // other two bands have no knob on this board, so they stay on screen — but the
    // one the hardware can reach now does what the label on the case says.
    toggleFilterLowMode(force) {
      const on = force == null ? !this.filterLowMode : !!force;
      this.filterLowMode = on;
      const chip = this.knobModeChip;
      if (chip) {
        chip.textContent = on ? 'KNOB LOW EQ' : 'KNOB FILTER';
        chip.classList.toggle('on', on);
      }
      ['A', 'B'].forEach((id) => {
        const deck = this.decks[id];
        if (!deck || !deck.ui) return;
        // Whatever the knob is no longer on goes back to neutral, so neither a
        // filter sweep nor a bass cut can be left applied where the hardware can
        // no longer undo it. Leaving LOW EQ hands the knob back to the filter, so
        // the bass returns to 0 dB and any kill on it is released on the same press.
        if (on) deck.ui.filter.set(0);
        else this.resetEQBand(deck, 'low');
      });
      U.toast(
        on
          ? 'Filter/Low knob → LOW EQ: turn left to kill the bass, right to lift it'
          : 'Filter/Low knob → FILTER: bass back to 0 dB, turn left to sweep the top off',
        'ok'
      );
    }

    // Where a deck's single physical knob is pointing right now.
    hardwareKnob(deck, v01) {
      if (!deck.ui) return;
      if (this.filterLowMode) deck.ui.low.set(v01);
      else deck.ui.filter.set(v01);
    }

    // Back to the detent: 0 dB and no kill. Used by a double-click, and by the
    // knob mode switch, which must not strand a bass cut the hardware cannot undo.
    resetEQBand(deck, band) {
      const knob = deck.ui && deck.ui[band];
      if (!knob) return;
      deck.eqKilled = deck.eqKilled || { high: false, mid: false, low: false };
      deck.eqKilled[band] = false;
      knob.el.querySelector('.knob').classList.remove('kill');
      knob.set(0.5);
    }

    eqKill(deck, band) {
      const on = deck.toggleEqKill(band);
      const knob = deck.ui && deck.ui[band];
      if (knob) knob.el.querySelector('.knob').classList.toggle('kill', on);
      U.report('eq: deck ' + deck.id + ' ' + band + ' ' + (on ? 'killed' : 'restored'));
    }

    // PLAY + SHIFT on the Go: back to the cue point and run.
    restartFromCue(deck) {
      if (!deck.loaded) return;
      deck.seek(deck.cuePoint);
      if (!deck.playing) deck.toggle();
    }

    grabPlatter(deck) {
      if (!deck.loaded || !deck.vinylMode || deck.scratching) return;
      deck.beginScratch();
    }

    releasePlatter(deck) {
      if (deck.scratching) deck.endScratch();
    }

    // SHIFT + LOAD B on the Go, and the jog touch sensor it enables.
    toggleVinyl(force) {
      const on = force == null ? !this.decks.A.vinylMode : !!force;
      ['A', 'B'].forEach((id) => {
        this.decks[id].vinylMode = on;
      });
      U.toast(on ? 'Vinyl mode ON — the jog scratches when touched' : 'Vinyl mode OFF — the jog bends only', 'ok');
    }

    togglePfl(deck) {
      deck.setCue(!deck.cueOn);
      if (deck.ui.pfl) deck.ui.pfl.classList.toggle('on', !!deck.cueOn);
      // PFL is a listen-only tap. The deck keeps playing in the main output
      // wherever its channel fader and the crossfader put it, and the cue copy
      // leaves on its own output - so cueing can never make the room louder or
      // bring in a deck the crossfader has faded out.
      const eng = this.engine;
      if (deck.cueOn && !eng.cueDeviceId && !eng.cueJack) {
        U.toast('Deck ' + deck.id + ' is in the cue bus but nothing is playing it — open CANS and check the controller jack', 'bad');
      } else if (deck.cueOn) {
        U.toast(
          'Deck ' + deck.id + ' cued — ' +
            (eng.cueJack && !eng.cueDeviceId
              ? 'controller headphone jack only, stereo; the main jack keeps the crossfader'
              : 'headphones only, main untouched'),
          'ok'
        );
      }
      U.report(
        'cue: deck ' + deck.id + ' PFL ' + (deck.cueOn ? 'on' : 'off') +
          ' — cue output ' + (this.engine.cueDeviceId || (this.engine.cueJack ? 'card pair 3-4' : 'none'))
      );
    }

    // LOAD on the mixer loads the selected track; a quick second press clones the
    // other deck onto this one, which is how VirtualDJ's mapper reads the button
    // ("doubleclick ? clone_from_deck : load").
    pressLoad(deckId) {
      const now = performance.now();
      this._loadTap = this._loadTap || {};
      if (this._loadTap[deckId] && now - this._loadTap[deckId] < 450) {
        this._loadTap[deckId] = 0;
        this.cloneDeck(deckId);
        return;
      }
      this._loadTap[deckId] = now;
      this.loadSelected(deckId);
    }

    // Instant double: the same track, at the same tempo and position, on the
    // other deck — beat-matched by definition, so the two can be swapped.
    async cloneDeck(deckId) {
      const to = this.decks[deckId];
      const from = this.decks[deckId === 'A' ? 'B' : 'A'];
      if (!from.loaded) {
        U.toast('Nothing on deck ' + from.id + ' to clone', 'bad');
        return false;
      }
      const wasPlaying = from.playing;
      const pos = from.position;
      to.load(from.track);
      to.setRate(from.rate, true);
      to.pitchRange = from.pitchRange;
      if (to.ui && to.ui.pitchFader) {
        to.ui.pitchFader.set((from.rate - 1) * 100 / from.pitchRange);
      }
      to.seek(pos);
      if (wasPlaying) await to.play();
      U.toast('Deck ' + deckId + ' ← ' + from.track.name + ' (cloned from ' + from.id + ')', 'ok');
      return true;
    }

    // One line in tdj-log.txt per launch: the audio outputs the browser can see.
    // The Go's headphone jack only exists for us once Windows exposes it as its
    // own playback device, so this is the line that answers whether it does.
    async reportAudioOutputs() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        U.report('audio: this browser cannot list output devices at all');
        return;
      }
      let outputs = [];
      try {
        outputs = await this.engine.outputs();
      } catch (err) {
        U.report('audio: listing output devices failed: ' + err.message);
        return;
      }
      this._outputCount = outputs.length;
      // The count only says whether the cue bus has anywhere of its own to go.
      // A cued deck never leaves the master either way.
      const named = outputs.filter((d) => d.label);
      const list = outputs.map((d, i) => d.label || 'output ' + (i + 1) + ' (name hidden)');
      const sink = typeof document.createElement('audio').setSinkId === 'function';
      const controller = outputs.find((d) => /numark|mixtrack|usb audio device/i.test(d.label || ''));
      const maxCh = this.engine.ctx ? this.engine.ctx.destination.maxChannelCount : 0;
      let win = { endpoints: [] };
      try {
        const r = await fetch('/endpoint', { cache: 'no-store' });
        if (r.ok) win = await r.json();
      } catch (err) {}
      // Web Audio only says how many channels the endpoint offers. Whether those
      // channels are two stereo pairs or a 4.0 layout with a centre and a sub is
      // Windows' business, so the launcher reads it and this line repeats it —
      // no guessing, and no claiming Windows withheld something it did not.
      const jackState = this.engine.cueJack
        ? 'live — master 1-2, headphones 3-4, both stereo'
        : maxCh >= 4
          ? 'four channels offered but the pair is switched off — USE THE CARD JACK in CANS'
          : 'not on this output (' + maxCh + ' channel' + (maxCh === 1 ? '' : 's') + ' here)';
      const parts = [
        'audio: ' + outputs.length + ' output(s)' + (list.length ? ': ' + list.join(' | ') : ' (none reported)'),
        'channels the endpoint offers: ' + maxCh + ' (this app is using ' +
          (this.engine.ctx ? this.engine.ctx.destination.channelCount : 0) + ')',
        'controller jack (master 1-2, cue 3-4): ' + jackState,
        'main output: ' +
          (this.engine.ctx && this.engine.ctx.sinkId
            ? this.engine.mainDeviceLabel || 'a chosen device'
            : 'Windows default'),
        'cue to a chosen output: ' + (sink ? 'available' : 'NOT available in this browser'),
      ];
      const winList = Array.isArray(win.endpoints) ? win.endpoints : [];
      // Which endpoint the browser is on can be read off the channel count: the
      // Go is the only four-channel render endpoint with it plugged in, so a
      // two-channel answer means the mix is going somewhere else entirely.
      if (winList.length) {
        const match = winList.filter((e) => Number(e.channels) === maxCh);
        const where = match.length === 1
          ? match[0].name + ' (mask 0x' + Number(match[0].mask).toString(16) + ', ' + match[0].layout + ')'
          : match.length
            ? 'one of: ' + match.map((e) => e.name).join(', ')
            : 'no active endpoint reports ' + maxCh + ' channel(s)';
        parts.push('the browser is rendering to: ' + maxCh + ' channel(s) — ' + where);
      }
      if (winList.length) {
        parts.push(
          'Windows endpoints: ' +
            winList
              .map((e) => e.name + ' — ' + e.channels + ' ch, mask 0x' + Number(e.mask).toString(16) + ' (' + e.layout + ')')
              .join(' | ')
        );
      }
      // Channels 3-4 only reach the headphone jack from the page when Windows lays
      // the card out as quad (0x33). The Go's driver insists on 0xF (L, R, centre,
      // sub), and Chrome folds 3-4 into the main pair on that layout - so the cue
      // would land in the room and never in the headphones. In that case the cue
      // bus is handed to the launcher's cue bridge, which writes channels 3-4
      // directly in the card's own format.
      const goEp = winList.find((e) => Number(e.channels) === 4);
      const needBridge = !!goEp && Number(goEp.mask) !== 0x33 && maxCh >= 4;
      if (this.engine.cueBridge) {
        parts.push('headphones: cue bridge live (' + (this.engine.cueBridgeInfo || '') + ')');
      } else if (needBridge && !this._bridgeTried) {
        this._bridgeTried = true;
        parts.push('headphones: card is laid out 0x' + Number(goEp.mask).toString(16) +
          ' (Chrome cannot reach 3-4) - starting the cue bridge');
        this.startCueBridge();
      }
      if (this.engine.cueJack && needBridge) {
        parts.push('WARNING: the in-browser jack pair is on but the layout is 0x' + Number(goEp.mask).toString(16) +
          ' - channels 3-4 fold into the main pair');
      }
      if (controller) parts.push('controller interface visible as its own output: ' + controller.label);
      // A two-channel answer means the mix is on some other card, and no routing
      // in here can put the cue in the Go's jack until it moves. Say it once,
      // out loud, instead of leaving PFL silently dead.
      if (maxCh > 0 && maxCh < 4 && !this._warnedMixOffGo) {
        const go = winList.find((e) => Number(e.channels) >= 4);
        if (go) {
          this._warnedMixOffGo = true;
          setTimeout(() => {
            U.toast('The mix is on ' + maxCh + ' channels, not the Mixtrack Go. Set "' + go.name + '" as the Windows default output and reload — only that card carries the headphones.', 'bad');
          }, 6000);
        }
      }
      if (outputs.length && !named.length) {
        parts.push('Windows hides the names until this page is allowed to see devices');
      }
      U.report(parts.join(' — '));
    }

    /* ------------------------------------------------------------ EQ modes */

    eqLabel(band) {
      const m = EQ_MODES[this.eqMode] || EQ_MODES.classic;
      return m.bands[band] || band.toUpperCase();
    }

    // Switches both decks' three EQ knobs to another mode, VirtualDJ style. The
    // knobs keep their positions; only what they cut or boost changes.
    setEqMode(mode, quiet) {
      if (!EQ_MODES[mode]) mode = 'classic';
      this.eqMode = mode;
      U.store.set('eqMode', mode);
      ['A', 'B'].forEach((id) => {
        const deck = this.decks[id];
        if (!deck) return;
        deck.setEqMode(mode);
        ['high', 'mid', 'low'].forEach((band) => {
          const knob = deck.ui[band];
          if (!knob) return;
          knob.set(knob.value, true);
          knob.el.setAttribute('aria-label', this.eqLabel(band));
        });
      });
      const lbl = document.querySelector('[data-ref="eqmode-label"]');
      if (lbl) lbl.textContent = ['high', 'mid', 'low'].map((b) => this.eqLabel(b)).join(' · ');
      if (!quiet) U.toast('EQ mode: ' + EQ_MODES[mode].name, 'ok');
    }

    openEqModes() {
      const row = (key) => {
        const m = EQ_MODES[key];
        return (
          '<button class="eqm-row' + (this.eqMode === key ? ' on' : '') + '" data-eqm="' + key + '">' +
          '<span class="eqm-box"></span><span>' + m.name + ' <i>(' + m.blurb + ')</i></span></button>'
        );
      };
      const cur = EQ_MODES[this.eqMode] || EQ_MODES.classic;
      const knobs = ['high', 'mid', 'low']
        .map((b) => '<div class="eqm-knob"><span class="eqm-dial"></span><b>' + cur.bands[b] + '</b></div>')
        .join('') + '<div class="eqm-knob dim"><span class="eqm-dial"></span><b>FILTER</b></div>';
      this.openModal(
        'Equalizer controls',
        '<div class="eqm">' +
          '<div class="eqm-text">' +
          '<p>Pick what the three EQ knobs on each deck do. The knobs keep their positions when you switch — only what they cut or boost changes. ' +
          'Far left kills the part, the centre detent leaves it alone, far right boosts it. Right-click a knob to kill it, double-click to reset.</p>' +
          '<h3>Advanced EQ mode</h3>' +
          row('classic') + row('ezremix') + row('modern') +
          '<p class="eqm-note">EZRemix and ModernEQ are built from band splits and centre/side, not an AI stem model, so a vocal ' +
          'mixed wide or a bassline panned centre can bleed between knobs a little.</p>' +
          '</div>' +
          '<div class="eqm-preview">' + knobs + '</div>' +
          '</div>'
      );
      document.querySelectorAll('[data-eqm]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.setEqMode(btn.dataset.eqm);
          this.openEqModes();
        });
      });
    }

    // Starts the launcher's cue bridge (see engine.setCueBridge) and says how it went.
    async startCueBridge() {
      const eng = this.engine;
      eng.onCueBridgeLost = () => {
        U.report('audio: cue bridge connection lost');
        U.toast('Headphone link to the launcher dropped - reload to bring the headphones back', 'bad');
      };
      let ok = false;
      try {
        ok = await eng.setCueBridge(true);
      } catch (err) {
        eng.cueBridgeInfo = 'FAIL ' + err.message;
      }
      U.report('audio: cue bridge ' + (ok ? 'live' : 'failed') + ' - ' + (eng.cueBridgeInfo || ''));
      U.toast(
        ok
          ? 'Headphones live on the Mixtrack Go - press a deck\'s headphone button to cue it'
          : 'Headphone bridge failed: ' + (eng.cueBridgeInfo || 'unknown') + ' (details in tdj-log.txt)',
        ok ? 'ok' : 'bad'
      );
      if (document.getElementById('modal').classList.contains('show') && this._cansTimer) this.openHeadphones();
      return ok;
    }

    loadSelected(deckId) {
      const list = this.library.visible();
      const track = list.find((t) => t.id === this.library.selected);
      if (!track) {
        U.toast('Select a track in the library first', 'bad');
        return;
      }
      this.library.load(track, deckId);
      U.toast(track.name + ' → deck ' + deckId, 'ok');
    }

    browseLibrary(step) {
      const list = this.library.visible();
      if (!list.length) return;
      let i = list.findIndex((t) => t.id === this.library.selected);
      if (i < 0) i = 0;
      const next = U.clamp(i + step, 0, list.length - 1);
      this.library.selected = list[next].id;
      this.library.render();
      const row = document.querySelector('.track-row.sel');
      if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
    }

    createWaves(deck) {
      const el = deck.view.el;
      const ov = new DJ.WaveformView(el.querySelector('[data-ref="waveOverview"]'), 'overview');
      const zoom = new DJ.WaveformView(el.querySelector('[data-ref="waveZoom"]'), 'zoom');

      // The canvases are measured once at build time; if the grid has not settled yet
      // they keep a stale size. Re-measure whenever the element actually changes size.
      if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => {
          ov.resize();
          zoom.resize();
          ov.draw();
          zoom.draw();
        });
        ro.observe(ov.cv);
        ro.observe(zoom.cv);
      }
      ov.attach(deck);
      zoom.attach(deck);
      deck.ui.waveOverview = ov;
      deck.ui.waveZoom = zoom;
      [ov, zoom].forEach((view) => {
        view.cv.addEventListener('pointerdown', (e) => {
          if (!deck.loaded) return;
          e.preventDefault();
          deck.seek(view.timeAt(e.clientX));
        });
      });
    }

    bindDeckEvents(deck) {
      const el = deck.view.el;

      el.addEventListener('pointerdown', () => this.setActiveDeck(deck.id), true);

      el.addEventListener('click', (e) => {
        const loop = e.target.closest('[data-loop]');
        if (loop) {
          deck.loopBeats(parseFloat(loop.dataset.loop));
          return;
        }
        const range = e.target.closest('[data-range]');
        if (range) {
          this.setPitchRange(deck, parseFloat(range.dataset.range));
          return;
        }
        const act = e.target.closest('[data-act]');
        if (act) this.deckAction(deck, act.dataset.act, act);
      });

      // scratch jog
      const jog = deck.view.jog;
      let pointerId = null;
      let lastY = 0;
      let rot = 0;
      jog.addEventListener('pointerdown', (e) => {
        if (!deck.loaded) return;
        e.preventDefault();
        pointerId = e.pointerId;
        try {
          jog.setPointerCapture(e.pointerId);
        } catch (err) {}
        if (deck.beginScratch()) {
          lastY = e.clientY;
          jog.classList.add('scratching');
        }
      });
      jog.addEventListener('pointermove', (e) => {
        if (pointerId !== e.pointerId || !deck.scratching) return;
        const dy = lastY - e.clientY;
        lastY = e.clientY;
        deck.scratchBy(dy * 0.0045);
        rot += dy * 1.6;
        deck.view.jogMark.style.transform = 'rotate(' + (rot % 360) + 'deg)';
      });
      const endJog = (e) => {
        if (pointerId !== e.pointerId) return;
        pointerId = null;
        jog.classList.remove('scratching');
        deck.endScratch();
      };
      jog.addEventListener('pointerup', endJog);
      jog.addEventListener('pointercancel', endJog);

      // drop a file straight onto a deck, or drag a library track onto it
      el.addEventListener('dragover', (e) => {
        const types = (e.dataTransfer && Array.from(e.dataTransfer.types || [])) || [];
        if (types.indexOf('Files') < 0 && types.indexOf('application/x-tdj-track') < 0) return;
        e.preventDefault();
        try {
          e.dataTransfer.dropEffect = 'copy';
        } catch (err) {}
      });
      el.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        const trackId = Number((dt && dt.getData && dt.getData('application/x-tdj-track')) || 0);
        if (trackId) {
          e.preventDefault();
          e.stopPropagation();
          document.getElementById('drop-overlay').classList.remove('show');
          const dragged = this.library.tracks.find((t) => t.id === trackId);
          if (dragged) this.library.load(dragged, deck.id);
          return;
        }
        const files = Array.from((dt && dt.files) || []);
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        document.getElementById('drop-overlay').classList.remove('show');
        const media = files.filter((f) => U.isMediaFile(f));
        if (!media.length) {
          U.toast('That drop has no audio or video in it', 'bad');
          return;
        }
        this.loadFileToDeck(deck, media[0]);
        if (media.length > 1) this.library.addFiles(media.slice(1));
      });
    }

    /* ------------------------------------------------------------- mixer */

    buildMixer() {
      const mixer = document.getElementById('mixer');
      const strip = (id) =>
        '<div class="strip" data-deck="' + id + '">' +
        '<div class="strip-head"><span>' + id + '</span><span class="dot"></span></div>' +
        '<div class="strip-body"><div style="flex:1" data-ref="fader-' + id + '"></div>' +
        '<canvas class="meter" data-ref="meter-' + id + '" width="18" height="120"></canvas></div>' +
        '<div class="strip-foot"><button class="tbtn" data-act="pfl-' + id + '" data-midi="deck:' + id + ':pfl">PFL</button></div>' +
        '</div>';

      mixer.innerHTML =
        '<div class="mixer-top">' +
        '<button class="eq-mode-btn" data-act="eqmode" title="EQ mode - like VirtualDJ: traditional, EZRemix or ModernEQ">' +
        '<span data-ref="eqmode-label">HIGH · MID · LOW</span> <span class="caret">▾</span></button>' +
        '<div class="strip-row">' + strip('A') +
        '<div class="eq-col" data-deck="A" data-ref="eqcol-A"></div>' +
        '<div class="eq-col" data-deck="B" data-ref="eqcol-B"></div>' +
        strip('B') + '</div>' +
        '<div class="mixfx-row"><span>MIX FX</span><select data-ref="mixfxtype">' +
        MIX_FX.map((f) => '<option value="' + f.id + '">' + f.label + '</option>').join('') +
        '</select></div></div>' +
        '<div class="xf-zone">' +
        '<div class="xf-labels"><span>A</span><span class="mid">CROSSFADER</span><span>B</span></div>' +
        '<div class="xf-row"><div style="flex:1" data-ref="xfader"></div></div>' +
        '<div class="xf-curve"><span>CURVE</span>' +
        '<select data-ref="curve"><option value="smooth">SMOOTH</option><option value="linear">LINEAR</option><option value="sharp">SHARP</option></select>' +
        '<button class="chip" data-act="knobmode" title="What each deck FILTER/LOW knob does — SHIFT + LOAD 1 on the controller flips it too">KNOB FILTER</button>' +
        '<button class="chip" data-act="automix">AUTO MIX</button></div>' +
        '<div class="xf-curve"><span>FADE FX</span>' +
        '<button class="chip" data-act="fadefx" title="The deck the crossfader leaves takes this effect - the Go FADE FX button does the same">FADE FX</button>' +
        '<select data-ref="fadefxtype">' +
        FADE_FX.map((f) => '<option value="' + f.label + '">' + f.label + '</option>').join('') +
        '</select></div>' +
        '</div>';

      ['A', 'B'].forEach((id) => {
        const deck = this.decks[id];
        deck.ui.channel = new DJ.Fader({
          min: 0,
          max: 1,
          value: 0.85,
          default: 0.85,
          midi: 'deck:' + id + ':channel',
          onChange: (v) => deck.setChannel(v),
        });
        mixer.querySelector('[data-ref="fader-' + id + '"]').appendChild(deck.ui.channel.el);
        this.midiTargets['deck:' + id + ':channel'] = (v01) => deck.ui.channel.set(v01);

        deck.ui.meter = new DJ.Meter(mixer.querySelector('[data-ref="meter-' + id + '"]'), [deck.meterL, deck.meterR]);

        const pfl = mixer.querySelector('[data-act="pfl-' + id + '"]');
        deck.ui.pfl = pfl;
        pfl.addEventListener('click', () => this.togglePfl(deck));
      });

      this.xfader = new DJ.Fader({
        horizontal: true,
        split: true,
        min: 0,
        max: 1,
        value: 0.5,
        default: 0.5,
        midi: 'app:crossfader',
        onChange: (v) => this.setCrossfader(v),
      });
      mixer.querySelector('[data-ref="xfader"]').appendChild(this.xfader.el);
      this.midiTargets['app:crossfader'] = (v01) => this.xfader.set(v01);

      const curve = mixer.querySelector('[data-ref="curve"]');
      curve.addEventListener('change', () => {
        this.xfCurve = curve.value;
        this.applyCrossfader();
      });
      mixer.querySelector('[data-act="automix"]').addEventListener('click', () => this.autoMix());
      this.knobModeChip = mixer.querySelector('[data-act="knobmode"]');
      mixer.querySelector('[data-act="eqmode"]').addEventListener('click', () => this.openEqModes());
      // VirtualDJ's layout: each deck's EQ in the mixer between the channel
      // faders, top to bottom as the mode names them, with its MIX FX knob below.
      ['A', 'B'].forEach((id) => {
        const deck = this.decks[id];
        const col = mixer.querySelector('[data-ref="eqcol-' + id + '"]');
        ['high', 'mid', 'low'].forEach((band) => {
          const k = deck.ui[band];
          if (!k) return;
          k.el.querySelector('.knob').style.setProperty('--knob-size', '36px');
          col.appendChild(k.el);
        });
        deck.ui.mixfx = new DJ.Knob({
          label: 'MIX FX',
          min: -1,
          max: 1,
          value: 0,
          default: 0,
          bipolar: true,
          size: 36,
          midi: 'deck:' + id + ':mixfx',
          onChange: (v) => deck.setMixFx(v),
        });
        deck.ui.mixfx.el.classList.add('mixfx-knob');
        col.appendChild(deck.ui.mixfx.el);
        this.midiTargets['deck:' + id + ':mixfx'] = (v01) => deck.ui.mixfx.set(-1 + v01 * 2);
      });
      const mixSel = mixer.querySelector('[data-ref="mixfxtype"]');
      mixSel.value = U.store.get('mixFxType', 'filter');
      const applyMix = () => {
        U.store.set('mixFxType', mixSel.value);
        ['A', 'B'].forEach((id) => this.decks[id].setMixFxType(mixSel.value));
      };
      mixSel.addEventListener('change', applyMix);
      applyMix();
      this.setEqMode(U.store.get('eqMode', 'classic'), true);
      this.knobModeChip.addEventListener('click', () => this.toggleFilterLowMode());
      this.fadeFxChip = mixer.querySelector('[data-act="fadefx"]');
      this.fadeFxChip.addEventListener('click', () => this.toggleFadeFx());
      this.fadeFxSelect = mixer.querySelector('[data-ref="fadefxtype"]');
      this.fadeFxSelect.addEventListener('change', () => {
        this.fadeFxType = this.fadeFxSelect.value;
        this.syncFadeFx();
        if (this.fadeFxOn) U.toast('FADE FX: ' + this.fadeFxType, 'ok');
      });
      this.syncFadeFx();
    }

    buildTopbar() {
      this.masterFader = new DJ.Fader({
        horizontal: true,
        min: 0,
        max: 1,
        value: 0.85,
        default: 0.85,
        midi: 'app:master',
        onChange: (v) => this.engine.setMaster(v),
      });
      document.getElementById('master-fader').appendChild(this.masterFader.el);
      this.midiTargets['app:master'] = (v01) => this.masterFader.set(v01);
      this.midiTargets['app:browse'] = (step) => this.browseLibrary(step);
      // The Go's cue-level knob: how loud PFL is in the headphones.
      this.midiTargets['app:cuelevel'] = (v01) => this.engine.setCue(v01);
      this.midiTargets['app:load'] = () => this.loadSelected(this.activeDeck);
      this.midiTargets['app:load:A'] = () => this.pressLoad('A');
      this.midiTargets['app:load:B'] = () => this.pressLoad('B');
      this.midiTargets['app:vinyl'] = (v) => {
        if (v <= 0.5) return;
        this.toggleVinyl();
      };
      // SHIFT + LOAD A: the Filter/Low knob's mode on both decks.
      this.midiTargets['app:filterlow'] = (v) => {
        if (v <= 0.5) return;
        this.toggleFilterLowMode();
      };
      // FADE FX on the mixer arms the crossfader effect, as the name says.
      this.midiTargets['app:fadefx'] = (v) => {
        if (v <= 0.5) return;
        this.toggleFadeFx();
      };

      this.masterMeter = new DJ.Meter(
        document.getElementById('master-meter'),
        [this.engine.masterL, this.engine.masterR],
        { horizontal: true }
      );

      document.getElementById('btn-record').addEventListener('click', () => this.toggleRecord());
      document.getElementById('btn-cans').addEventListener('click', () => this.openHeadphones());
      document.getElementById('btn-diag').addEventListener('click', () => this.openDiagnostics());
      this.syncCueChip();
      this.syncSplitChip();
      // Split cue is gone, and it must never come back by itself: it is what
      // panned deck A into one ear and deck B into the other. Both outputs stay
      // full stereo, so a stored choice from an older build is cleared here.
      U.store.set('splitChoice', false);
      document.getElementById('btn-midi').addEventListener('click', async () => {
        await this.midi.ensureAccess();
        this.openMidi();
      });
      document.getElementById('btn-help').addEventListener('click', () => this.openHelp());
      this.bindUiZoom();
      document.getElementById('modal-close').addEventListener('click', () => this.closeModal());
      document.getElementById('modal').addEventListener('click', (e) => {
        if (e.target.id === 'modal') this.closeModal();
      });
    }

    /* --------------------------------------------------------------- size */

    // The console is a fixed-height grid, so on a short screen a deck scrolls
    // inside its own box. FIT measures the real content and picks the largest
    // zoom that keeps every control on screen; the button also steps down to
    // fixed sizes for anyone who prefers to choose.
    bindUiZoom() {
      const btn = document.getElementById('btn-ui');
      if (!btn) return;
      btn.addEventListener('click', () => {
        const order = ['fit', 1, 0.9, 0.8, 0.75];
        const at = order.indexOf(this.uiZoomMode);
        this.uiZoomMode = order[(at + 1) % order.length];
        U.store.set('uiZoom', this.uiZoomMode);
        this.applyUiZoom();
      });
      this.uiZoomMode = U.store.get('uiZoom', 'fit');
      // One measure here so the console is sized before its first paint, then the
      // window resize listener is the only trigger.
      this.applyUiZoom();
      // That is the whole automatic side of FIT: one measurement now, then the
      // window resize listener further down. A ResizeObserver and a one second
      // polling loop used to re-run the same fit twice more - both are gone.
    }

    uiOverflows() {
      const app = document.getElementById('app');
      const parts = [app].concat(U.$$('.deck-body, .strip-body, .mixer-top, .sampler-grid'));
      return parts.some(
        (el) => el && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
      );
    }

    applyUiZoom() {
      const app = document.getElementById('app');
      if (!app) return;
      const mode = this.uiZoomMode || 'fit';
      let zoom = 1;
      if (mode === 'fit') {
        app.style.setProperty('--ui-zoom', '1');
        if (this.uiOverflows()) {
          for (let z = 0.98; z >= 0.7; z -= 0.02) {
            app.style.setProperty('--ui-zoom', z.toFixed(2));
            zoom = z;
            if (!this.uiOverflows()) break;
          }
        }
      } else {
        zoom = Number(mode) || 1;
        app.style.setProperty('--ui-zoom', String(zoom));
      }
      const btn = document.getElementById('btn-ui');
      if (btn) btn.textContent = 'UI ' + (mode === 'fit' ? 'FIT ' : '') + Math.round(zoom * 100) + '%';
      requestAnimationFrame(() => {
        ['A', 'B'].forEach((id) => {
          const deck = this.decks[id];
          if (!deck || !deck.ui) return;
          deck.ui.waveOverview.resize();
          deck.ui.waveZoom.resize();
          if (deck.ui.meter) deck.ui.meter.resize();
        });
        if (this.masterMeter) this.masterMeter.resize();
      });
    }

    buildFileInput() {
      this.fileInput = document.createElement('input');
      this.fileInput.type = 'file';
      this.fileInput.accept =
        'audio/*,video/*,' +
        '.wav,.mp3,.flac,.ogg,.oga,.opus,.m4a,.aac,.wma,.aiff,.ape,.wv,.mka,' +
        '.mp4,.m4v,.mov,.webm,.ogv,.mkv,.avi,.wmv,.flv,.mpg,.mpeg,.ts,.m2ts,.vob,.3gp';
      this.fileInput.multiple = true;
      this.fileInput.style.display = 'none';
      document.body.appendChild(this.fileInput);
      this.fileInput.addEventListener('change', () => {
        const files = Array.from(this.fileInput.files || []);
        if (!files.length) return;
        if (this._pickerTarget) {
          this.loadFileToDeck(this._pickerTarget, files[0]);
          this._pickerTarget = null;
        } else {
          this.library.addFiles(files);
        }
      });
    }

    pickFiles() {
      this._pickerTarget = null;
      this.fileInput.value = '';
      this.fileInput.click();
    }

    pickFile(deck) {
      this._pickerTarget = deck;
      this.fileInput.value = '';
      this.fileInput.click();
    }

    buildFolderInput() {
      this.folderInput = document.createElement('input');
      this.folderInput.type = 'file';
      this.folderInput.multiple = true;
      this.folderInput.setAttribute('webkitdirectory', '');
      this.folderInput.setAttribute('directory', '');
      this.folderInput.style.display = 'none';
      document.body.appendChild(this.folderInput);
      this.folderInput.addEventListener('change', () => {
        const files = Array.from(this.folderInput.files || []);
        if (!files.length) return;
        const rel = files[0].webkitRelativePath || '';
        const top = rel ? rel.split('/')[0] : 'folder';
        this.library.importFileList(files, top);
      });
    }

    // One click maps a whole music folder: every audio file, subfolders included.
    async pickFolder() {
      if (typeof window.showDirectoryPicker === 'function') {
        let dir = null;
        try {
          dir = await window.showDirectoryPicker({ id: 'tdj-music', mode: 'read' });
        } catch (err) {
          if (err && (err.name === 'AbortError' || err.name === 'NotAllowedError')) return;
          dir = null;
        }
        if (dir) {
          await this.importFolderHandle(dir);
          return;
        }
      }
      this.folderInput.value = '';
      this.folderInput.click();
    }

    // Used by FOLDER and by the RESTORE chip, so a remembered folder comes back
    // the same way it went in.
    async importFolderHandle(dir) {
      // Every folder becomes its own node in the library tree, with its own
      // access, so adding one never strands the songs of another.
      await this.library.importFolder(dir);
    }

    async loadFileToDeck(deck, file) {
      try {
        U.toast('Loading ' + file.name + '…');
        const track = await this.library.addFile(file);
        if (track) deck.load(track);
      } catch (err) {
        console.error(err);
        U.toast('Could not load ' + file.name, 'bad');
      }
    }

    /* ------------------------------------------------------------ actions */

    other(deck) {
      return this.decks[deck.id === 'A' ? 'B' : 'A'];
    }

    setActiveDeck(id) {
      this.activeDeck = id;
      Object.keys(this.decks).forEach((key) => {
        const d = this.decks[key];
        if (d && d.view) d.view.el.classList.toggle('active', key === id);
      });
    }

    deckAction(deck, act, el) {
      switch (act) {
        case 'play':
          deck.toggle();
          break;
        case 'cue':
          this.cuePressed(deck);
          break;
        case 'sync':
          deck.syncTo(this.other(deck));
          break;
        case 'benddn':
          deck.bend(-1);
          break;
        case 'bendup':
          deck.bend(1);
          break;
        case 'keylock':
          deck.setKeylock(!deck.keylock);
          if (el) el.classList.toggle('on', deck.keylock);
          break;
        case 'tap':
          deck.tapTempo();
          break;
        case 'bpmhalf':
          if (deck.bpm) deck.setBpm(deck.bpm / 2);
          break;
        case 'bpmdbl':
          if (deck.bpm) deck.setBpm(deck.bpm * 2);
          break;
        case 'griddn':
          deck.nudgeGrid(-1);
          break;
        case 'gridup':
          deck.nudgeGrid(1);
          break;
        case 'loopin':
          deck.loopIn();
          break;
        case 'loopout':
          deck.loopOut();
          break;
        case 'loopexit':
          deck.exitLoop();
          break;
        case 'loophalf':
          deck.halveLoop();
          break;
        case 'loopdbl':
          deck.doubleLoop();
          break;
        case 'padmode':
          this.stepPadMode(deck, 1);
          break;
        case 'acap':
        case 'inst':
          deck.toggleStem(act === 'acap' ? 'acapella' : 'instrumental');
          break;
        case 'quant':
          this.quantize = !this.quantize;
          if (el) {
            el.classList.toggle('on', this.quantize);
            el.textContent = this.quantize ? 'ON' : 'OFF';
          }
          break;
        case 'eject':
          if (deck.loaded) {
            deck.unload();
            if (this.video) this.video.attach(deck.id, null);
            deck.view.title.textContent = 'no track loaded';
            deck.view.title.classList.add('empty');
            deck.view.el.classList.remove('loaded');
            deck.view.key.textContent = '—';
            deck._padSig = null;
          }
          break;
        case 'fxon':
          if (deck.fxEnabled) this.clearDeckFx(deck);
          else {
            deck.fxEnabled = true;
            deck.fx.setAmount(deck.fxAmount);
            this.syncFxButton(deck);
          }
          break;
        case 'load':
          this.pickFile(deck);
          break;
        default:
          break;
      }
    }

    cuePressed(deck) {
      if (!deck.loaded) return;
      if (deck.playing) {
        deck.pause();
        deck.seek(deck.cuePoint);
        return;
      }
      if (Math.abs(deck.position - deck.cuePoint) < 0.03) {
        deck.play();
      } else {
        deck.setCuePoint();
        U.toast('Cue set @ ' + U.fmtClock(deck.cuePoint));
      }
    }

    setPitchRange(deck, range) {
      deck.pitchRange = range;
      deck.view.rangeBtns.forEach((b) => b.classList.toggle('on', parseFloat(b.dataset.range) === range));
      deck.setPitchPct(U.clamp(deck.pitchPct, -range, range));
    }

    setCrossfader(v) {
      this.crossfaderValue = U.clamp(v, 0, 1);
      this.applyCrossfader();
    }

    applyCrossfader() {
      const x = this.crossfaderValue;
      let ga;
      let gb;
      switch (this.xfCurve) {
        case 'linear':
          ga = 1 - x;
          gb = x;
          break;
        case 'sharp':
          ga = U.clamp((0.5 - x) * 8 + 1, 0, 1);
          gb = U.clamp((x - 0.5) * 8 + 1, 0, 1);
          break;
        default:
          ga = Math.cos((x * Math.PI) / 2);
          gb = Math.sin((x * Math.PI) / 2);
      }
      if (this.decks.A) this.decks.A.setCrossfaderGain(ga);
      if (this.decks.B) this.decks.B.setCrossfaderGain(gb);
      this.applyFadeFx(x, ga, gb);
    }

    /* ------------------------------------------------------------- fade fx */

    fadeFxSpec() {
      return FADE_FX.find((f) => f.label === this.fadeFxType) || FADE_FX[0];
    }

    // Whichever way the crossfader travels, the deck it is leaving is the one
    // that takes the effect, and the depth is how far it has gone from that deck:
    // nothing at the deck's own end, the whole effect at the other deck. A deck
    // that is not playing has nothing to drain, so it is left dry instead of
    // washed. It all lets go the moment the fader heads back to that deck.
    applyFadeFx(x, ga, gb) {
      if (x > this._xfPrev + 0.0005) this._fadeDeck = 'A';
      else if (x < this._xfPrev - 0.0005) this._fadeDeck = 'B';
      this._xfPrev = x;
      const spec = this.fadeFxSpec();
      ['A', 'B'].forEach((id) => {
        const deck = this.decks[id];
        if (!deck) return;
        const leaving = this.fadeFxOn && id === this._fadeDeck && deck.playing;
        deck.setFadeFx(leaving ? (1 - (id === 'A' ? ga : gb)) * (spec.depth || 1) : 0, spec);
      });
    }

    toggleFadeFx(force) {
      const on = force == null ? !this.fadeFxOn : !!force;
      this.fadeFxOn = on;
      this.syncFadeFx();
      if (!on) {
        ['A', 'B'].forEach((id) => this.decks[id] && this.decks[id].setFadeFx(0));
      }
      U.toast(
        on
          ? 'FADE FX on: ' + this.fadeFxType + ' comes in on the deck the crossfader leaves'
          : 'FADE FX off: the crossfader is a plain fader again',
        'ok'
      );
    }

    syncFadeFx() {
      const chip = this.fadeFxChip;
      if (chip) {
        chip.textContent = this.fadeFxOn ? 'FADE FX ON' : 'FADE FX';
        chip.classList.toggle('on', this.fadeFxOn);
      }
      const sel = this.fadeFxSelect;
      if (sel && sel.value !== this.fadeFxType) sel.value = this.fadeFxType;
    }

    animateCrossfade(from, to, seconds) {
      const t0 = performance.now();
      cancelAnimationFrame(this._xfRaf);
      const step = () => {
        const k = U.clamp((performance.now() - t0) / Math.max(80, seconds * 1000), 0, 1);
        const eased = k * k * (3 - 2 * k);
        this.setCrossfader(from + (to - from) * eased);
        if (this.xfader) this.xfader.set(this.crossfaderValue, true);
        if (k < 1) this._xfRaf = requestAnimationFrame(step);
      };
      step();
    }

    autoMix() {
      const A = this.decks.A;
      const B = this.decks.B;
      const src = A.playing ? A : B.playing ? B : null;
      const dst = src === A ? B : A;
      if (!src) {
        U.toast('Start a deck first, then press AUTO MIX', 'bad');
        return;
      }
      if (!dst.loaded) {
        U.toast('Load a track on deck ' + dst.id + ' first', 'bad');
        return;
      }
      dst.syncTo(src);
      if (!dst.playing) dst.play();
      const beats = 8;
      const seconds = (60 / (src.effectiveBpm || 120)) * beats;
      const from = this.crossfaderValue;
      const to = dst.id === 'B' ? 1 : 0;
      this.animateCrossfade(from, to, seconds);
      U.toast('Auto-mixing over ' + beats + ' beats → deck ' + dst.id, 'ok');
    }

    /* ---------------------------------------------------------- recording */

    async toggleRecord() {
      const btn = document.getElementById('btn-record');
      if (!this.recording) {
        try {
          await this.engine.startRecording();
          this.recording = true;
          this._recStart = performance.now();
          btn.classList.add('live');
          btn.textContent = '■ STOP';
          U.toast('Recording master output…', 'ok');
        } catch (err) {
          U.toast(err.message || 'Recording unavailable', 'bad');
        }
        return;
      }
      const blob = await this.engine.stopRecording();
      this.recording = false;
      btn.classList.remove('live');
      btn.textContent = '● REC';
      if (!blob) {
        U.toast('Nothing was recorded', 'bad');
        return;
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      U.download(blob, 'take-dj-over-' + stamp + '.wav');
      U.toast('Saved ' + (blob.size / 1048576).toFixed(1) + ' MB WAV', 'ok');
    }

    /* --------------------------------------------------------------- demo */

    async loadDemo() {
      try {
        U.toast('Synthesising demo tracks…');
        const ctx = this.engine.ctx;
        const a = await DJ.makeDemoTrack(ctx, 'A');
        const b = await DJ.makeDemoTrack(ctx, 'B');
        const ta = await this.library.addBuffer(a.buffer, a.name, 'demo-a', a.bpm, 0);
        const tb = await this.library.addBuffer(b.buffer, b.name, 'demo-b', b.bpm, 0);
        this.decks.A.load(ta);
        this.decks.B.load(tb);
        U.toast('Demo loaded on A and B — play one, then SYNC the other', 'ok');
      } catch (err) {
        console.error(err);
        U.toast('Demo generation failed: ' + err.message, 'bad');
      }
    }

    /* ------------------------------------------------------------- render */

    startFrameLoop() {
      this._lastFrameAt = 0;
      this._stallReported = false;
      const loop = (ts) => {
        requestAnimationFrame(loop);
        this.frame(ts);
      };
      requestAnimationFrame(loop);

      // Chromium stops requestAnimationFrame for an occluded or hidden window --
      // an RDP session, a minimised window, another window on top -- while Web Audio
      // keeps playing. The clock and the waveforms then freeze even though the track
      // is running. This watchdog drives the same frame at ~8 fps whenever rAF has
      // gone quiet for 250 ms, so the console never looks dead.
      setInterval(() => {
        if (performance.now() - (this._lastFrameAt || 0) < 250) return;
        if (!this._stallReported) {
          this._stallReported = true;
          if (U.report) U.report('render loop: requestAnimationFrame stalled, interval fallback is driving the UI');
        }
        this.frame(performance.now());
      }, 120);
    }

    frame(ts) {
      this._lastFrameAt = performance.now();
      try {
        this.renderFrame(ts);
      } catch (err) {
        this._frameErrors = (this._frameErrors || 0) + 1;
        if (this._frameErrors === 1) {
          console.error('[frame]', err);
          if (U.report) U.report('frame error: ' + (err && err.stack ? err.stack : err));
        }
      }
    }

    renderFrame(ts) {
      const text = ts - this._lastText > 45;
      if (text) this._lastText = ts;
      for (const deck of [this.decks.A, this.decks.B]) {
        try {
          this.renderDeck(deck, text);
        } catch (err) {
          this._deckErrors = this._deckErrors || {};
          if (!this._deckErrors[deck.id]) {
            this._deckErrors[deck.id] = err;
            console.error('[renderDeck ' + deck.id + ']', err);
            if (U.report) U.report('renderDeck ' + deck.id + ' error: ' + (err && err.stack ? err.stack : err));
          }
        }
      }
      const midiLed = document.getElementById('midi-led');
      if (midiLed && this.midi) {
        midiLed.classList.toggle('on', !!this.midi.lastMessageAt && performance.now() - this.midi.lastMessageAt < 150);
      }
      if (this.masterMeter) {
        this.masterMeter.draw();
        if (text) {
          const lvl = this.masterMeter.level;
          const dbEl = document.getElementById('master-db');
          if (dbEl) dbEl.textContent = lvl > 0.0008 ? U.gainToDb(lvl).toFixed(1) : '-∞';
        }
      }
    }

    renderDeck(deck, text) {
      if (!deck || !deck.view) return;
      const v = deck.view;
      if (text) {
        const pos = deck.position;
        v.time.textContent = U.fmtClock(pos);
        v.remain.textContent = '-' + U.fmtShort(Math.max(0, deck.duration - pos));
        const bpmTxt = deck.bpm ? U.fmtBpm(deck.effectiveBpm) : '---';
        if (v.bpm.textContent !== bpmTxt) v.bpm.textContent = bpmTxt;
        v.pitch.textContent = U.fmtPct(deck.pitchPct);
        v.pitchRead.textContent = U.fmtPct(deck.pitchPct);
        v.state.textContent = deck.scratching
          ? 'SCRATCH'
          : deck.loop.active
          ? 'LOOP'
          : deck.playing
          ? 'PLAYING'
          : deck.loaded
          ? 'PAUSED'
          : 'EMPTY';
        v.play.textContent = deck.playing ? '❚❚' : '▶';
        v.play.classList.toggle('playing', deck.playing);
        v.play.disabled = !deck.loaded;
        v.exitBtn.classList.toggle('on', deck.loop.active);
        v.loopBtns.forEach((b) => {
          const beats = parseFloat(b.dataset.loop);
          b.classList.toggle('on', deck.loop.active && deck.loop.beats > 0 && Math.abs(deck.loop.beats - beats) < 0.02);
        });
        const sig = (deck.padMode || 'hotcue') + ':' +
          (deck.loopBank == null ? LOOP_BANK_DEFAULT : deck.loopBank) + ':' +
          (deck.loop.active ? (deck.loop.beats || 0).toFixed(2) : '-') + ':' +
          (deck.padFx ? deck.padFx.key : '-') + ':' +
          (deck.stemFxPad ? deck.stemFxPad.key : '-') + ':' +
          STEM_PADS.map((s) => (deck.stemMutes && deck.stemMutes[s.stem] ? '1' : '0')).join('') + ':' +
          (deck.fxEnabled ? deck.fxType : '-') + ':' +
          deck.hotcues.map((h) => (h == null ? '-' : h.toFixed(2))).join('|');
        if (sig !== deck._padSig) {
          deck._padSig = sig;
          this.renderPads(deck);
        }
        if (deck.ui.pitchFader && !deck.ui.pitchFader.dragging) {
          const n = U.clamp(deck.pitchPct / (deck.pitchRange || 8), -1, 1);
          deck.ui.pitchFader.set(n, true);
        }
        const keyBtn = v.el.querySelector('[data-act="keylock"]');
        if (keyBtn) keyBtn.classList.toggle('on', !!deck.keylock);
        this.syncFxButton(deck);
      }
      const waves = deck.ui || {};
      if (waves.waveOverview) waves.waveOverview.draw();
      if (waves.waveZoom) waves.waveZoom.draw();
      if (deck.ui.meter) deck.ui.meter.draw();
    }

    renderPads(deck) {
      const mode = deck.padMode || 'hotcue';
      const bankIdx = deck.loopBank == null ? LOOP_BANK_DEFAULT : deck.loopBank;
      const bank = LOOP_BANKS[bankIdx];
      deck.view.pads.forEach((btn, i) => {
        const idx = btn.querySelector('.pad-i');
        // Loops GO: the pads carry the bank's four sizes, and the lower row is the
        // page's own bank selector and EXIT, like the arrows on VirtualDJ's skin.
        if (mode === 'loop') {
          if (i < 4) {
            const beats = bank.sizes[i];
            idx.textContent = i + 1;
            btn.classList.toggle('set', deck.loop.active && Math.abs((deck.loop.beats || 0) - beats) < 0.02);
            btn.querySelector('.pad-t').textContent = loopLabel(beats);
            btn.title = 'Loop ' + loopLabel(beats) + ' beats — ' + bank.name + ' bank';
          } else if (i < 7) {
            idx.textContent = '';
            btn.classList.toggle('set', bankIdx === i - 4);
            btn.querySelector('.pad-t').textContent = LOOP_BANKS[i - 4].name;
            btn.title = LOOP_BANKS[i - 4].name + ' bank — ' + LOOP_BANKS[i - 4].sizes.map(loopLabel).join(' / ') + ' beats';
          } else {
            idx.textContent = '';
            btn.classList.toggle('set', deck.loop.active);
            btn.querySelector('.pad-t').textContent = 'EXIT';
            btn.title = 'Leave the loop';
          }
          return;
        }
        if (mode === 'fx') {
          const shifted = i >= 4;
          const spec = (shifted ? PAD_FX_SHIFT : PAD_FX)[i % 4];
          idx.textContent = shifted ? 'SH' : String(i + 1);
          btn.querySelector('.pad-t').textContent = spec.short;
          btn.classList.toggle('set', this.padFxActive(deck, i % 4, shifted));
          btn.title =
            (shifted ? 'SHIFT + pad ' : 'Pad ') + (i % 4 + 1) + ' — ' + spec.title +
            (spec.latch ? ' · tap to latch, hold over a second to apply only while held' : ' · hold to apply, let go to release');
          return;
        }
        if (mode === 'stems') {
          if (i < 4) {
            const spec = STEM_PADS[i];
            idx.textContent = String(i + 1);
            btn.querySelector('.pad-t').textContent = spec.short;
            btn.classList.toggle('set', this.stemMuted(deck, i));
            btn.title = 'Pad ' + (i + 1) + ' - pull ' + spec.title + '; tap again to bring it back';
          } else {
            const spec = STEM_FX[i - 4];
            idx.textContent = 'SH';
            btn.querySelector('.pad-t').textContent = spec.short;
            btn.classList.toggle('set', this.stemFxActive(deck, i - 4));
            btn.title =
              'SHIFT + pad ' + (i - 3) + ' - ' + spec.title +
              '; tap to latch, hold over a second to apply only while held';
          }
          return;
        }
        idx.textContent = i + 1;
        const t = deck.hotcues[i];
        const set = t != null;
        btn.classList.toggle('set', set);
        const label = btn.querySelector('.pad-t');
        if (label) label.textContent = set ? U.fmtClock(t) : '—';
        btn.title = set
          ? 'Hot cue ' + (i + 1) + ' @ ' + U.fmtClock(t) + ' — shift-click to clear'
          : 'Set hot cue ' + (i + 1);
      });
    }

    /* ------------------------------------------------------- deck callbacks */

    // Where unclaimed MIDI notes go: the studio's selected track while it is open,
    // otherwise the SYNTH tab.
    midiTarget() {
      return this.studioUI && this.studioUI.isOpen ? this.studioUI : this.synth;
    }

    buildPanes() {
      const section = document.getElementById('sampler');
      const tabs = U.$$('.ptab', section);
      const panes = {
        pads: document.getElementById('pane-pads'),
        video: document.getElementById('pane-video'),
        synth: document.getElementById('pane-synth'),
      };
      const show = (name) => {
        tabs.forEach((b) => b.classList.toggle('on', b.dataset.pane === name));
        Object.keys(panes).forEach((k) => {
          if (panes[k]) panes[k].hidden = k !== name;
        });
        if (name === 'video' && this.video) this.video.paint();
        if (this.synth) this.synth.setVisible(name === 'synth');
      };
      tabs.forEach((b) => b.addEventListener('click', () => show(b.dataset.pane)));
      this.showPane = show;
      show('pads');
    }

    onDeckLoaded(deck) {
      if (this.video) this.video.attach(deck.id, deck.track);
      if (!deck.track) return;
      if (this.stems) this.stems.request(deck);
      deck.track.accent = deck.id === 'A' ? '#23d5ee' : '#f45fb0';
      const v = deck.view;
      if (!v) return;
      v.title.textContent = deck.track.name;
      v.title.classList.remove('empty');
      v.el.classList.add('loaded');
      v.key.textContent = deck.track.keyName || '—';
      v.el.querySelector('[data-ref="key"]').textContent = deck.track.keyName || '—';
      deck.ui.waveOverview.cacheKey = '';
      deck.ui.waveZoom.cacheKey = '';
      deck.padFx = null;
      deck.stemFxPad = null;
      STEM_PADS.forEach((s) => {
        clearInterval(deck['_stemTail_' + s.stem]);
        deck['_stemTail_' + s.stem] = null;
      });
      clearInterval(deck._fxTail);
      deck._fxTail = null;
      deck._padSig = null;
      this.renderPads(deck);
      if (this.library) this.library.render();
    }

    onDeckState(deck) {
      // Nothing is feeding the crossfader effect once a deck stops, so it lets go
      // rather than ringing the delay on over silence.
      if (!deck.playing && deck.setFadeFx) deck.setFadeFx(0);
      const pfl = document.querySelector('[data-act="pfl-' + deck.id + '"]');
      if (pfl) pfl.classList.toggle('on', !!deck.cueOn);
      const view = deck.view;
      if (!view || !view.el) return;
      const acap = view.el.querySelector('[data-act="acap"]');
      if (acap) acap.classList.toggle('on', deck.stemMode === 'acapella');
      const inst = view.el.querySelector('[data-act="inst"]');
      if (inst) inst.classList.toggle('on', deck.stemMode === 'instrumental');
      // AI stems progress beside ACAP / INST.
      const badge = view.el.querySelector('[data-ref="aistems"]');
      if (badge && this.stems) {
        const txt = this.stems.label(deck);
        badge.textContent = txt;
        badge.className = 'ai-badge' + (deck.aiBuffer ? ' ready' : deck.aiState && deck.aiState.state === 'failed' ? ' bad' : txt ? ' busy' : '');
        badge.title = deck.aiBuffer
          ? 'AI stems ready: ACAPELLA keeps only the vocals, INSTRUMENTAL removes them completely'
          : deck.aiState && deck.aiState.error
            ? deck.aiState.error
            : 'Separating this track with AI in the background - ACAP / INST use the filter version until it is ready';
      }
    }

    /* --------------------------------------------------------------- chrome */

    updateAudioState() {
      const el = document.getElementById('audio-state');
      if (!el) return;
      const ctx = this.engine.ctx;
      if (ctx && ctx.state === 'running') {
        el.classList.add('live');
        el.textContent = Math.round(ctx.sampleRate / 1000) + ' kHz · ' + this.engine.latencyMs + ' ms';
      } else {
        el.classList.remove('live');
        el.textContent = 'audio suspended — click anywhere';
      }
      if (this.recording && this._recStart) {
        const btn = document.getElementById('btn-record');
        if (btn) btn.textContent = '■ ' + U.fmtShort((performance.now() - this._recStart) / 1000);
      }
    }

    openModal(title, html) {
      clearInterval(this._cansTimer);
      this._cansTimer = null;
      document.getElementById('modal-title').textContent = title;
      document.getElementById('modal-body').innerHTML = html;
      document.getElementById('modal').classList.add('show');
    }

    closeModal() {
      clearInterval(this._cansTimer);
      this._cansTimer = null;
      document.getElementById('modal').classList.remove('show');
    }

    /* --------------------------------------------------------- cue routing */

    // The console has one output until a second is chosen, and the cue bus (PFL)
    // follows that choice. Selecting the controller's headphone jack as its own
    // output puts PFL in the headphones only, including on the deck the
    // crossfader has faded out — which is how you time the next track in.
    async openHeadphones() {
      const eng = this.engine;
      let outs = [];
      try {
        outs = await eng.outputs();
      } catch (err) {
        outs = [];
      }
      const esc = (s) =>
        String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const routed = !!eng.cueDeviceId;
      const jack = !!eng.cueJack;
      const rows = outs
        .filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map(
          (d) =>
            '<button class="chip' + (routed && d.deviceId === eng.cueDeviceId ? ' on' : '') +
            '" data-cans="' + esc(d.deviceId) + '">' +
            esc(d.label || 'Output ' + String(d.deviceId).slice(0, 8)) +
            '</button>'
        )
        .join('');
      const canPick = !!(navigator.mediaDevices && navigator.mediaDevices.selectAudioOutput);
      // Chrome hides output names and ids until the origin has been granted a
      // device once, so a browser without its own picker needs a reveal step
      // before it can offer anything to choose.
      const needReveal = !canPick && !outs.some((d) => d.deviceId);
      const TAP_LABEL = { clean: 'clean', pre: 'pre-fader', post: 'post-fader' };
      const deckRows = ['A', 'B']
        .map((id) => {
          const dk = this.decks[id];
          const devOpts =
            '<option value="">off</option>' +
            outs
              .filter((o) => o.deviceId)
              .map(
                (o) =>
                  '<option value="' + esc(o.deviceId) + '"' + (dk.outDeviceId === o.deviceId ? ' selected' : '') + '>' +
                  esc(o.label || 'Output ' + String(o.deviceId).slice(0, 6)) + '</option>'
              )
              .join('');
          const tapOpts = ['clean', 'pre', 'post']
            .map(
              (t) =>
                '<option value="' + t + '"' + ((dk.outTap || 'pre') === t ? ' selected' : '') + '>' + TAP_LABEL[t] + '</option>'
            )
            .join('');
          return (
            '<div class="midi-actions"><b>DECK ' + id + '</b> ' +
            '<select id="deckout-' + id + '">' + devOpts + '</select> ' +
            '<select id="decktap-' + id + '">' + tapOpts + '</select></div>'
          );
        })
        .join('');
      this.openModal(
        'Headphone output',
        '<p>' +
          (eng.cueBridge
            ? 'Cue is on the <b>Mixtrack Go headphone jack</b> through the cue bridge — PFL is in the H socket only, and the main output keeps exactly what the faders and crossfader say. ' +
              '<button class="chip" id="cans-test">TEST JACKS</button>'
            : jack
            ? 'Cue is on the <b>controller headphone jack</b> — PFL is in the H socket only, and the main output keeps exactly what the faders and crossfader say.'
            : routed
              ? 'Cue bus on <b>' + esc(eng.cueDeviceLabel || 'a separate output') + '</b> — PFL is heard there only, and the main output is left exactly as the faders and crossfader have it.'
              : 'No cue output is chosen, so PFL has nowhere to play. Open <b>the controller headphone jack</b> below, or pick an output — every deck you cue is then heard there in stereo, while the main output keeps playing the mix.') +
          '</p>' +
          '<p class="cans-live" id="cans-live">reading the cue bus…</p>' +
          (routed && jack
            ? '<p><b>The card\'s headphone pair is muted while a second output is in use.</b> That is deliberate — PFL is heard ' +
              'in one place only — but it is the usual reason a working jack goes quiet. ' +
              '<button class="chip" id="cans-cardjack">USE THE CARD JACK</button></p>'
            : '') +
          '<p>That is what lets you hold a deck in the headphones while the crossfader sits at the other side, set its cue, ' +
          'time it, then fade it in. PFL is tapped before the channel fader and before the crossfader, so a faded-out deck still comes through.</p>' +
          (jack
            ? '<p><b>Controller headphone jack: live.</b> Windows is giving the browser all four channels of the card, so master goes to ' +
              (eng.cueJackSwap ? '3-4 and PFL to 1-2 (pairs swapped)' : '1-2 (M) and PFL to 3-4 (H)') +
              ' — the same split Mixxx, Open Jockey and Serato use. The CUE LEVEL knob on the board sets how loud the headphones are, ' +
              'and nothing about PFL touches the main jack.</p>' +
              '<div class="midi-actions"><button class="chip" id="cans-test">TEST JACKS</button>' +
              '<button class="chip' + (eng.cueJackSwap ? ' on' : '') + '" id="cans-swap">SWAP PAIRS</button>' +
              '<button class="chip" id="cans-nojack">USE THE STEREO OUTPUT</button></div>' +
              '<p>If the high tone never arrives, that pair is not wired to anything: <b>USE THE STEREO OUTPUT</b> hands the ' +
              'card back its main pair and turns split cue on, and the list below sends PFL to a second device instead. ' +
              'Nothing is lost but the reload, and nothing about PFL changes the main output either way.</p>'
            : eng.cueBridge
              ? ''
              : eng.maxChannels >= 4
              ? '<p><b>Controller headphone jack: switched off.</b> Windows is offering all four channels of the card, but the ' +
                'headphone pair is disconnected. <b>USE THE CARD JACK</b> puts it back: master stays on 1-2 and PFL goes to 3-4, ' +
                'both in stereo.</p>' +
                '<div class="midi-actions"><button class="chip" id="cans-checkjack">USE THE CARD JACK</button></div>'
              : '<p><b>Controller headphone jack: not on this output.</b> The browser is on a device with ' +
                (eng.ctx ? eng.ctx.destination.maxChannelCount : 2) + ' channel(s) right now. Set <b>MAIN OUTPUT</b> below to ' +
                '<b>Speakers (Numark MixTrack Go Audio)</b> — that is the card whose channels 3-4 are the headphones — and the jack ' +
                'comes back, in stereo, with the mix still on 1-2.</p>') +
          (jack || eng.cueBridge || !eng.ctx
            ? ''
            : '<div class="midi-actions"><button class="chip" id="cans-test">TEST OUTPUT</button></div>') +
          (outs.length <= 1 && !jack
            ? '<p><b>One output right now:</b> the Go is the card to use — it carries the main jack and the headphones as two ' +
              'stereo pairs of the same device, so no second output is needed.</p>'
            : '') +
          (jack ? '' : '<div class="midi-actions"><button class="chip" id="cans-reload">RELOAD APP</button></div>') +
          (canPick
            ? '<div class="midi-actions"><button class="chip" id="cans-pick">PICK OUTPUT…</button></div>'
            : needReveal
              ? '<div class="midi-actions"><button class="chip" id="cans-reveal">SHOW OUTPUTS…</button></div>'
              : '') +
          '<h3>Main output</h3>' +
          '<p>The mix leaves through Web Audio, which follows whichever card it is pointed at — the Windows default ' +
          'until something moves it. Choose your desktop card here and the board stops carrying the mix entirely, which is what lets ' +
          'the cue be audible on it. <b>Windows default</b> hands the choice back to mmsys.cpl.</p>' +
          '<div class="midi-actions"><select id="mainout">' +
          '<option value="">Windows default</option>' +
          outs
            .filter((o) => o.deviceId)
            .map(
              (o) =>
                '<option value="' + esc(o.deviceId) + '"' +
                (eng.ctx && eng.ctx.sinkId === o.deviceId ? ' selected' : '') + '>' +
                esc(o.label || 'Output ' + String(o.deviceId).slice(0, 6)) + '</option>'
            )
            .join('') +
          '</select>' +
          (navigator.mediaDevices && navigator.mediaDevices.selectAudioOutput
            ? '<button class="chip" id="mainpick">PICK…</button>'
            : '') +
          '</div>' +
          (outs.filter((o) => o.deviceId).length
            ? ''
            : '<p><b>No devices are listed yet.</b> Chrome keeps output ids and names hidden until this page has been given one, ' +
              'which is what <b>PICK…</b> does — its own dialog always lists every card.</p>') +
          '<h3>Deck outputs</h3>' +
          '<p>A deck can go to its own output — another sound card, a USB headset, or a virtual cable into a DAW. ' +
          'Clean is after tempo and key lock but before EQ, filter and FX; pre-fader is what PFL hears; post-fader is what the ' +
          'deck adds to the master.</p>' +
          deckRows +
          '<h3>Outputs</h3><div class="midi-actions">' +
          (rows || '<p>No separate outputs are listed. Plug the controller in, then use PICK OUTPUT…</p>') +
          '</div>' +
          '<div class="midi-actions"><button class="chip' + (routed ? '' : ' on') + '" id="cans-off">MASTER + SPLIT CUE</button></div>'
      );
      const on = (id, fn) => {
        const b = document.getElementById(id);
        if (b) b.addEventListener('click', fn);
      };
      const mainSel = document.getElementById('mainout');
      if (mainSel) {
        mainSel.addEventListener('change', () => {
          const opt = mainSel.options[mainSel.selectedIndex];
          this.routeMainDevice(mainSel.value, opt ? opt.textContent : '');
        });
      }
      on('mainpick', async () => {
        try {
          const dev = await navigator.mediaDevices.selectAudioOutput();
          await this.routeMainDevice(dev.deviceId, dev.label);
        } catch (err) {
          if (!err || err.name !== 'NotAllowedError') {
            U.toast('Main output: ' + (err && err.message ? err.message : err), 'bad');
          }
        }
      });
      on('cans-pick', async () => {
        try {
          const dev = await navigator.mediaDevices.selectAudioOutput();
          await this.routeCueDevice(dev.deviceId, dev.label);
        } catch (err) {
          if (err && err.name === 'NotAllowedError') U.toast('No output chosen');
          else U.toast('Could not use that output: ' + (err && err.message ? err.message : err), 'bad');
        }
      });
      on('cans-reveal', async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((t) => t.stop());
          U.toast('Outputs revealed — pick the headphone device', 'ok');
        } catch (err) {
          U.toast('Outputs stay hidden until device access is allowed', 'bad');
        }
        this.openHeadphones();
      });
      on('cans-off', () => this.routeCueDevice('', ''));
      on('cans-cardjack', () => this.routeCueDevice('', ''));
      // A live reading of what the cue bus is producing: silence means the app is
      // sending nothing (PFL off, cue gain down), audio means it is sending and the
      // silence is downstream of the browser.
      const live = document.getElementById('cans-live');
      const paint = () => {
        if (!live) return;
        const db = eng.cueLevelDb();
        const where = eng.cueDeviceId
          ? 'your chosen output'
          : eng.cueJack
            ? 'the card pair ' + (eng.cueJackSwap ? '1-2' : '3-4')
            : 'nowhere yet — pick a route below';
        live.textContent =
          db < -70
            ? 'Cue bus: silent. Press PFL on a deck and turn the CUE GAIN knob up — nothing is being sent to ' + where + '.'
            : 'Cue bus: ' + db.toFixed(0) + ' dB → ' + where + '. If the headphones are still quiet, the fault is past the browser.';
      };
      paint();
      clearInterval(this._cansTimer);
      this._cansTimer = setInterval(paint, 250);
      on('cans-checkjack', () => {
        this.engine.setCueJack(true);
        const w = this.engine.playJackTest();
        this.jackChecking = true;
        this.openHeadphones();
        U.toast(
          w
            ? '440 Hz on the main pair, 880 Hz on channels 3-4 — listen in the headphones'
            : 'Audio is not running yet — press play once, then check',
          w ? 'ok' : 'bad'
        );
      });
      on('cans-jackyes', () => {
        this.jackChecking = false;
        this.engine.setJackVerified(true);
        this.openHeadphones();
        U.toast('Headphone pair proved — PFL is on channels 3-4, and this is remembered', 'ok');
      });
      on('cans-jackno', () => {
        this.jackChecking = false;
        this.engine.setJackVerified(false);
        this.openHeadphones();
        U.toast('Noted — the pair stays on. Turn the CUE GAIN knob up and press TEST JACKS again', 'bad');
      });
      on('cans-nojack', () => {
        this.engine.setCueJack(false);
        this.setSplitCue(true);
        this.openHeadphones();
        U.toast('Second pair off — both outputs are stereo on the main pair', 'ok');
      });
      ['A', 'B'].forEach((id) => {
        const sel = document.getElementById('deckout-' + id);
        if (sel) {
          sel.addEventListener('change', () => {
            const opt = sel.options[sel.selectedIndex];
            this.routeDeckOut(id, sel.value, opt ? opt.textContent : '');
          });
        }
        const tap = document.getElementById('decktap-' + id);
        if (tap) tap.addEventListener('change', () => this.setDeckTap(id, tap.value));
      });
      on('cans-reload', () => location.reload());
      on('cans-test', () => {
        const w = this.engine.playJackTest();
        if (!w) {
          U.toast('Audio is not running yet — press play once, then test', 'bad');
          return;
        }
        U.toast(
          '440 Hz on ' + w.main + ' (main)' +
            (w.cue ? ', 880 Hz on ' + w.cue + ' (PFL)' : ', and no cue route is set, so there is no high tone'),
          'ok'
        );
      });
      on('cans-swap', () => {
        const on = this.engine.setJackSwap(!this.engine.cueJackSwap);
        this.openHeadphones();
        U.toast(on ? 'Pairs swapped — master on 3-4, PFL on 1-2' : 'Pairs back — master on 1-2, PFL on 3-4', 'ok');
      });
      U.$$('[data-cans]', document.getElementById('modal-body')).forEach((btn) => {
        btn.addEventListener('click', () => this.routeCueDevice(btn.dataset.cans, btn.textContent));
      });
    }

    async routeMainDevice(deviceId, label) {
      const eng = this.engine;
      if (!eng.ctx) {
        U.toast('Audio is not running yet — press play once, then choose an output', 'bad');
        return;
      }
      try {
        await eng.setMainDevice(deviceId, label);
      } catch (err) {
        U.toast('Main output: ' + (err && err.message ? err.message : err), 'bad');
        this.openHeadphones();
        return;
      }
      U.toast(deviceId ? 'Mix → ' + (label || 'chosen output') : 'Mix → Windows default', 'ok');
      this.reportAudioOutputs();
      if (document.getElementById('modal').classList.contains('show')) this.openHeadphones();
    }

    // A saved main output is only trusted if the browser still takes it: a card
    // unplugged since leaves a stale id behind, and a failed switch must not
    // leave the mix pointing at nothing.
    restoreMainDevice() {
      const eng = this.engine;
      if (!eng.ctx) return;
      const id = U.store.get('mainDeviceId', '');
      if (!id) return;
      const label = U.store.get('mainDeviceLabel', '');
      eng.setMainDevice(id, label).catch(() => {
        eng.mainDeviceId = '';
        U.store.set('mainDeviceId', '');
        U.store.set('mainDeviceLabel', '');
      });
    }

    // A deck on its own output: its stereo pair, on any output the browser can
    // address. Built the way openDJ does it — the route is a device plus a
    // channel pair, and the tap decides what travels down it.
    async routeDeckOut(deckId, deviceId, label) {
      const dk = this.decks[deckId];
      if (!dk) return;
      if (!deviceId) {
        if (dk.outEl) {
          try {
            dk.outEl.pause();
            dk.outEl.srcObject = null;
          } catch (err) {}
          dk.outEl = null;
        }
        dk.setOutDevice('', '');
        U.toast('Deck ' + deckId + ' output off', 'ok');
        return;
      }
      if (!dk.outEl) {
        const el = document.createElement('audio');
        el.autoplay = true;
        el.setAttribute('playsinline', '');
        el.style.display = 'none';
        document.body.appendChild(el);
        dk.outEl = el;
      }
      if (typeof dk.outEl.setSinkId !== 'function') {
        U.toast('This browser cannot send a deck to a chosen output', 'bad');
        return;
      }
      dk.outEl.srcObject = dk.outStream.stream;
      try {
        await dk.outEl.setSinkId(deviceId);
        await dk.outEl.play();
      } catch (err) {
        U.toast('Deck output: ' + (err && err.message ? err.message : err), 'bad');
        return;
      }
      dk.setOutDevice(deviceId, label || '');
      dk.setOutTap(dk.outTap || 'pre');
      U.toast('Deck ' + deckId + ' → ' + (label || 'chosen output') + ' (' + (dk.outTap || 'pre') + '-fader)', 'ok');
    }

    setDeckTap(deckId, tap) {
      const dk = this.decks[deckId];
      if (!dk) return;
      if (!dk.outDeviceId) {
        dk.outTap = tap;
        return;
      }
      dk.setOutTap(tap);
      U.toast('Deck ' + deckId + ' output now ' + tap + '-fader', 'ok');
    }

    // One screen of what this PC actually reports: the numbers the routes are
    // built from, and every device the browser is willing to name.
    async openDiagnostics() {
      const eng = this.engine;
      const ctx = eng.ctx;
      const dest = ctx ? ctx.destination : null;
      let outs = [];
      let ins = [];
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        outs = all.filter((d) => d.kind === 'audiooutput');
        ins = all.filter((d) => d.kind === 'audioinput');
      } catch (err) {}
      const esc = (s) =>
        String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      let win = { endpoints: [] };
      try {
        const r = await fetch('/endpoint', { cache: 'no-store' });
        if (r.ok) win = await r.json();
      } catch (err) {}
      const winList = Array.isArray(win.endpoints) ? win.endpoints : [];
      const midiNames = ((this.midi && this.midi.inputs) || []).map((i) => i.name || 'unnamed input');
      const named = (d, i) => d.label || 'name hidden (' + i + ')';
      const pairs = eng.cueJack
        ? 'two — main ' + (eng.cueJackSwap ? '3-4' : '1-2') + ', PFL ' + (eng.cueJackSwap ? '1-2' : '3-4')
        : 'one — stereo only';
      const cueRoute = eng.cueDeviceId
        ? 'second output: ' + (eng.cueDeviceLabel || String(eng.cueDeviceId).slice(0, 8))
        : eng.cueJack
          ? 'the card headphone pair (channels 3-4, stereo)'
          : 'not set — PFL has nowhere to play';
      const lines = [
        ['Browser', (navigator.userAgent.match(/(Chrome|Edge|Firefox)\/[\d.]+/) || ['not recognised'])[0]],
        ['Secure context', window.isSecureContext ? 'yes' : 'no — MIDI and output routing need 127.0.0.1 or https'],
        ['Audio engine', ctx ? ctx.state : 'not started'],
        ['Sample rate', ctx ? ctx.sampleRate + ' Hz' : '—'],
        ['Latency', ctx ? ((ctx.baseLatency || 0) * 1000).toFixed(1) + ' ms base, ' + ((ctx.outputLatency || 0) * 1000).toFixed(1) + ' ms output' : '—'],
        ['Channels offered', dest ? dest.maxChannelCount + ' (' + dest.channelCountMode + '), using ' + dest.channelCount : '—'],
        ['Card pairs', pairs],
        ['Jack pair', eng.cueJack ? 'in use — master 1-2, headphones 3-4' : 'not engaged'],
        ['Windows layout', winList.length
          ? winList.map((e) => e.name + ' — ' + e.channels + ' ch, mask 0x' + Number(e.mask).toString(16) + ' (' + e.layout + ')').join(' | ')
          : 'not readable — the launcher did not answer /endpoint'],
        ['Layout needed', 'none — the card is driven as four channels: master on 1-2, headphones on 3-4, both stereo'],
        ['Main output', eng.ctx && eng.ctx.sinkId
          ? (eng.mainDeviceLabel || 'a chosen device')
          : 'Windows default (mmsys.cpl)'],
        ['Browser output', (function () {
          const n = dest ? dest.maxChannelCount : 0;
          const match = winList.filter((e) => Number(e.channels) === n);
          return match.length === 1
            ? n + ' channels — ' + match[0].name
            : match.length
              ? n + ' channels — one of: ' + match.map((e) => e.name).join(', ')
              : n + ' channels — no active endpoint matches';
        })()],
        ['Cue route', cueRoute],
        ['Cue level', Math.round((eng.cueLevel || 0) * 100) + '%'],
        ['Outputs', outs.length + (outs.length ? ': ' + outs.map((d, i) => named(d, i + 1)).join(' | ') : ': none the browser can name')],
        ['Inputs', ins.length + (ins.length ? ': ' + ins.map((d, i) => named(d, i + 1)).join(', ') : '')],
        ['MIDI inputs', midiNames.length ? midiNames.join(', ') : 'none'],
        ['Deck A output', (this.decks.A.outDeviceLabel || 'off') + ' (' + (this.decks.A.outTap || 'pre') + '-fader)'],
        ['Deck B output', (this.decks.B.outDeviceLabel || 'off') + ' (' + (this.decks.B.outTap || 'pre') + '-fader)'],
      ];
      const body =
        '<div class="diag">' +
        lines.map((r) => '<div class="diag-row"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>').join('') +
        '</div>' +
        '<p>Channels are what Windows hands the browser, not what the card has: the Go is a four-channel card, and ' +
        'Quadraphonic in mmsys.cpl is what makes Windows offer all four. Output and input names stay hidden until this ' +
        'origin is allowed one device once — REVEAL does that, and the names then persist for the session.</p>' +
        '<div class="midi-actions">' +
        '<button class="chip" id="diag-test">TEST THE ROUTES</button>' +
        '<button class="chip" id="diag-copy">COPY</button>' +
        '<button class="chip" id="diag-reveal">REVEAL OUTPUTS</button>' +
        '<button class="chip" id="diag-jackcheck">CHECK THE JACK</button>' +
        '<button class="chip" id="diag-refresh">REFRESH</button>' +
        '<button class="chip" id="diag-reload">RELOAD APP</button></div>';
      this.openModal('Audio diagnostic', body);
      const on = (id, fn) => {
        const b = document.getElementById(id);
        if (b) b.addEventListener('click', fn);
      };
      on('diag-test', () => {
        const w = eng.playJackTest();
        U.toast(w ? '440 Hz on ' + w.main + (w.cue ? ', 880 Hz on ' + w.cue : ', no cue route') : 'Audio is not running yet', 'ok');
      });
      on('diag-copy', async () => {
        const text = lines.map((r) => r[0] + ': ' + r[1]).join('\n');
        try {
          await navigator.clipboard.writeText(text);
          U.toast('Copied — paste it wherever it is needed', 'ok');
        } catch (err) {
          U.toast('Could not reach the clipboard', 'bad');
        }
      });
      on('diag-reveal', async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((t) => t.stop());
          this.openDiagnostics();
        } catch (err) {
          U.toast('Output names stay hidden: ' + (err && err.message ? err.message : err), 'bad');
        }
      });
      on('diag-jackcheck', () => {
        eng.setCueJack(true);
        this.jackChecking = true;
        this.openHeadphones();
        const w = eng.playJackTest();
        U.toast(w ? '440 Hz main, 880 Hz channels 3-4 — answer in CANS' : 'Audio is not running yet', w ? 'ok' : 'bad');
      });
      on('diag-refresh', () => this.openDiagnostics());
      on('diag-reload', () => location.reload());
    }

    async routeCueDevice(id, label) {
      const eng = this.engine;
      try {
        await eng.setCueDevice(id, label);
      } catch (err) {
        U.toast('Cue output: ' + (err && err.message ? err.message : err), 'bad');
        return;
      }
      this.syncCueChip();
      // A chosen output is the normal route: the cue bus leaves on that device,
      // so split cue is not needed and goes off.
      this.engine.setSplitCue(false);
      this.syncSplitChip();
      this.closeModal();
      U.toast(
        id
          ? 'Cue bus → ' + (eng.cueDeviceLabel || 'headphone output') + ' · PFL is headphones-only now'
          : 'Cue bus back on the master · use SPLIT CUE for one-ear monitoring',
        'ok'
      );
    }

    // True while at least one deck is held on PFL.
    cueWanted() {
      return !!((this.decks.A && this.decks.A.cueOn) || (this.decks.B && this.decks.B.cueOn));
    }

    // Split cue is removed. It put the mix in one ear and PFL in the other, and a
    // one-eared main output is never acceptable here.
    setSplitCue() {
      this.engine.setSplitCue(false);
      U.store.set('splitChoice', false);
    }

    syncSplitChip() {
      const btn = document.getElementById('btn-split');
      if (btn) btn.hidden = true;
    }

    // Plugging a headset in adds an output and the browser says so here. The
    // count decides whether a cued deck can leave the master at all.
    watchAudioOutputs() {
      const md = navigator.mediaDevices;
      if (!md || !md.addEventListener) return;
      md.addEventListener('devicechange', () => {
        clearTimeout(this._devTimer);
        this._devTimer = setTimeout(() => this.reportAudioOutputs(), 400);
      });
    }

    syncCueChip() {
      const btn = document.getElementById('btn-cans');
      if (!btn) return;
      const on = !!this.engine.cueDeviceId || !!this.engine.cueJack;
      btn.classList.toggle('on', on);
      btn.title = this.engine.cueJack
        ? 'Cue is on the controller headphone jack (card channels 3-4) — click to change'
        : on
          ? 'Cue bus is on ' + (this.engine.cueDeviceLabel || 'a separate output') + ' — click to change'
          : 'Choose where PFL is heard — the controller jack if Windows offers four channels, or a second output';
    }

    openHelp() {
      const rows = [
        ['Space', 'Play / pause the focused deck'],
        ['A / B', 'Focus deck A or B'],
        ['1 – 8', 'Trigger hot cue on the focused deck'],
        ['Shift + 1 – 8', 'Clear that hot cue'],
        ['Q / P', 'Play / pause deck A / deck B'],
        ['Z / ÷', 'Cue deck A / deck B'],
        ['S', 'Sync the focused deck to the other'],
        ['L / Shift+L', '1-beat loop / exit loop'],
        ['K', 'Toggle keylock (master tempo)'],
        ['← / →', 'Jump 4 beats back / forward'],
        ['↑ / ↓', 'Nudge tempo ±0.2 %'],
        ['C', 'Slam the crossfader to the other side'],
        ['R', 'Start / stop recording'],
        ['Click a remix pad', 'Fire it, click it again to stop'],
        ['Shift + click a pad', 'Clear that pad'],
        ['Esc', 'Close this panel'],
      ];
      this.openModal(
        'Console guide',
        '<h3>Keyboard</h3><div class="kbd-grid">' +
          rows.map((r) => '<div><span>' + r[1] + '</span><b>' + r[0] + '</b></div>').join('') +
          '</div>' +
          '<h3>How it works</h3>' +
          '<ul>' +
          '<li><b>Import</b> audio files (or drop them anywhere) — each track is decoded, analysed for a waveform and tempo, and added to the library.</li>' +
          '<li><b>Load</b> a track to A or B from the library, then hit play. <b>SYNC</b> matches tempo and beat phase to the other deck.</li>' +
          '<li><b>Double-tapping LOAD A/B</b> clones the other deck onto this one at its tempo and position — the instant double.</li>' +
          '<li><b>Tempo</b>: the pitch fader changes speed like a turntable; a controller fader is read at 14-bit, so fine nudges are possible. <b>KEY</b> turns on master tempo, which shifts pitch back so the key stays put.</li>' +
          '<li><b>Jog</b>: drag the wheel, or touch the controller\'s platter, to grab and scratch the waveform like a record. ' +
          '<b>SHIFT + LOAD B</b> switches vinyl mode; with it off the jog only bends the tempo.</li>' +
          '<li><b>Loops</b> are beat-length and quantised to the grid. <b>IN</b>/<b>OUT</b> set a manual loop.</li>' +
          '<li><b>EQ</b>: LOW, MID and HIGH on every deck, from a hard kill at the far left to +12 dB at the far right, ' +
          '0 dB at 12 o\'clock. Double-click a band to reset it, right-click to kill it and again to bring it back. ' +
          'The controller has one Filter/Low knob per deck: <b>SHIFT + LOAD 1</b>, or the KNOB chip by the crossfader, switches it ' +
          'between the filter and the bass; the band the knob leaves goes back to neutral.</li>' +
          '<li><b>Fade FX</b>: the Go FADE FX button, or the FADE FX chip by the crossfader, turns the fader into an effect. ' +
          'The deck the crossfader is leaving takes it, deeper the further the fader goes, and it lets go as that deck comes back. ' +
          'ECHO, REVERB, FLANGER or CRUSH, picked in the box beside the chip.</li>' +
          '<li><b>Recording</b> captures the master output (post-limiter) and saves a 16-bit WAV.</li>' +
          '<li><b>MIDI</b>: a Numark Mixtrack Go maps itself as soon as it is plugged in. For any other controller, open the MIDI panel, switch on LEARN, then click a knob, fader, pad or transport button and move that control on your device.</li>' +
          '<li><b>Pad pages</b>: the four pads on the controller follow a page you pick with its <b>MODE</b> button — ' +
          'HOT CUES (shift clears the cue), LOOPS GO — the manual\'s three banks, SMALL 1/8–1, NORMAL 1–8 and LARGE 8–64 beats, ' +
          'SHIFT + pad 1/2/3 picking the bank, SHIFT + pad 4 leaving the loop — PAD FX GO: BEATGRID, ECHO 1/2, PHASER 16 and FLANGER 8, ' +
          'with LOOP ROLL 1/2, ECHO OUT 1, BRAKESTART and SCALEDOWN under SHIFT; tapping a pad latches an effect and holding it past ' +
          'a second applies it only while the pad is down, as the Go\'s manual says ' +
          'and SAMPLER (shift stops that pad) - and STEMS+FX: pads 1-4 pull vocals, melody, bass and drums, ' +
          'SHIFT + the same pads put Vocal Echo, Vocal Reverb, Instrument BeatGrid and Instrument Echo on one stem only; ' +
          'tapping a pad latches the effect and holding it past a second applies it only while held. ' +
          'The four stems are bands of the deck rather than a separation model, since a page cannot split a track it has loaded. ' +
          'Double-tap MODE on hot cues to reach hot cues 5–8. The <b>PADS</b> button on each deck shows and changes the page.</li>' +
          '<li><b>Remix pads</b> take any audio file or a track dragged from the library. A click fires a pad, a second click stops it, ' +
          '<b>LOOP</b> keeps it running, <b>LAYER</b> lets pads stack (off = one pad at a time) and <b>STOP</b> clears them all.</li>' +
          '<li><b>FOLDER</b> scans a whole music folder, subfolders included, and adds every audio file to the library.</li>' +
          '</ul>' +
          '<h3>Known limits</h3>' +
          '<p><b>Cue</b>: a cued deck plays in the headphones <i>instead of</i> the master, so you can set it up on one side while the other side plays out. ' +
          'PFL is tapped before the channel fader, so a deck the crossfader has faded out is still heard. ' +
          'Pick the headphone output under <b>CANS</b>; when Windows reports a single output, pressing <b>PFL</b> switches <b>SPLIT CUE</b> on by itself, ' +
          'so the cued deck plays in one ear and the mix in the other, and off again when the last deck is released. ' +
          'A controller Windows reports as a single output cannot be split by the browser - a second output (USB headset, PC headphone jack) is what gives true cueing. ' +
          'Library state is per-session: browsers cannot re-read local files after a reload, though cue points and BPM are remembered per file. ' +
          'Tempo changes are turntable-style by default; keylock is a granular shifter and can add slight artefacts at large tempo jumps.</p>' +
          '<p>Effects: DELAY, BEATGRID, REVERB, FLANGER, PHASER, CRUSH, STUTTER. Drag a knob vertically, shift-drag for fine control, double-click to reset.</p>'
      );
    }

    openMidi() {
      const midi = this.midi;
      const devRow = (d, kind) =>
        '<div class="midi-dev"><span class="dot ' + (midi.status === 'denied' ? '' : 'on') + '"></span>' +
        (d.name || kind) + '<span class="midi-io">' + kind + '</span></div>';
      const deviceRows =
        (midi.inputs.length ? midi.inputs.map((d) => devRow(d, 'IN')).join('') : '') +
        (midi.outputs.length ? midi.outputs.map((d) => devRow(d, 'OUT')).join('') : '');
      const devices = deviceRows || '<div class="midi-dev"><span class="dot"></span>no devices</div>';
      const mapRows = Object.keys(midi.map)
        .sort()
        .map(
          (key) =>
            '<div class="map-row"><b>' + key + '</b><span>' + midi.map[key] +
            '</span><button class="chip tiny" data-unbind="' + key + '">×</button></div>'
        )
        .join('');
      const log = midi.log.length ? midi.log.slice(0, 30).join('\n') : 'no messages yet';
      const unbound = midi.unboundActions();
      const essentials = this.midiEssentials().filter((a) => unbound.indexOf(a) >= 0);
      const others = unbound.length - essentials.length;
      const listed = this.midiShowAll ? unbound : essentials;
      const unboundRows = listed
        .map(
          (a) =>
            '<div class="map-row"><b>' + a + '</b><span></span>' +
            '<button class="chip tiny" data-learn="' + a + '">LEARN</button></div>'
        )
        .join('');

      this.openModal(
        'MIDI controllers',
        '<p class="midi-status ' + midi.status + '">' + midi.statusText() + '</p>' +
          '<p>Messages received: <b>' + midi.messageCount + '</b>' +
          (midi.lastMessageAt ? ' · last ' + Math.round(performance.now() - midi.lastMessageAt) + ' ms ago' : '') + '</p>' +
          '<h3>Devices</h3><div class="midi-list">' + devices + '</div>' +
          '<h3>Mapping</h3>' +
          '<p>Turn LEARN on, click any knob, fader, pad or transport button in the console, then move that control ' +
          'on your device. Bindings are saved in this browser and remember the MIDI channel, so the two decks of one ' +
          'controller stay separate. A Numark Mixtrack Go is mapped automatically the moment it is plugged in.</p>' +
          '<p>Current map: <b>' + midi.presetLabel() + '</b></p>' +
          (midi.importNote ? '<p class="midi-status ready">' + midi.importNote + '</p>' : '') +
          '<div class="midi-actions">' +
          '<button class="chip' + (this.midiLearnMode ? ' on' : '') + '" id="midi-learn">' +
          (this.midiLearnMode ? 'LEARN ON' : 'LEARN OFF') + '</button>' +
          '<button class="chip' + (midi.feedback ? ' on' : '') + '" id="midi-feedback">LED ' +
          (midi.feedback ? 'ON' : 'OFF') + '</button>' +
          '<button class="chip" id="midi-preset-go">MIXTRACK GO</button>' +
          '<button class="chip" id="midi-defaults">GENERIC 8-PAD</button>' +
          '<button class="chip' + (midi.traceOn ? ' on' : '') + '" id="midi-trace">TRACE ' +
          (midi.traceOn ? 'ON' : 'OFF') + '</button>' +
          '<button class="chip" id="midi-import">IMPORT MIXXX MAP…</button>' +
          '<button class="chip" id="midi-clear">CLEAR</button>' +
          '</div>' +
          '<p id="learn-status">' +
          (midi.learnTarget ? 'Waiting for a control → ' + midi.learnTarget.action : 'No control armed.') +
          '</p>' +
          '<div class="midi-map">' + (mapRows || '<p>No bindings yet.</p>') + '</div>' +
          '<h3>Not bound (' + listed.length + (this.midiShowAll ? ' of ' + unbound.length : '') + ')</h3>' +
          '<p>' +
          (this.midiShowAll
            ? 'Every action this console can perform. Arm one, then move the control you want on your device: only that action is bound.'
            : 'The controls that make a console playable, and this map has no button for them. Arm one, then move the control ' +
              'you want on your device: only that action is bound, the rest of the map stays as it is.') +
          '</p>' +
          '<div class="midi-map">' +
          (unboundRows || '<p>Every action in this list has a control on this map.</p>') +
          '</div>' +
          '<div class="midi-actions">' +
          (this.midiShowAll
            ? '<button class="chip" id="midi-showless">SHOW THE ESSENTIALS</button>'
            : others
              ? '<button class="chip" id="midi-showall">SHOW ALL ' + unbound.length + ' ACTIONS</button>'
              : '') +
          '</div>' +
          '<p>Every press is written to <b>tdj-log.txt</b> while TRACE is on, with the channel, ' +
          'note/CC and the binding it found — so a control that does nothing can be identified from the log. ' +
          '<b>ACAPELLA</b> keeps the centre channel (where the vocal normally sits) and <b>INSTRUMENTAL</b> cancels it, ' +
          'both on the deck itself and on the controller. <b>Touching the jog</b> grabs the platter and <b>SHIFT + LOAD B</b> ' +
          'switches vinyl mode, which is what lets the jog scratch. Only SHIFT + LOAD A (the Filter/EQ-Low switch) stays ' +
          'unbound, because this console has a FILTER and a LOW knob on every deck.</p>' +
          '<h3>Incoming</h3><div class="midi-log">' + log + '</div>'
      );

      const on = (id, fn) => {
        const b = document.getElementById(id);
        if (b) b.addEventListener('click', fn);
      };
      on('midi-learn', () => {
        this.midiLearnMode = !this.midiLearnMode;
        this.openMidi();
      });
      on('midi-feedback', () => {
        midi.feedback = !midi.feedback;
        U.store.set('midiFeedback', midi.feedback);
        this.openMidi();
      });
      on('midi-trace', () => {
        midi.traceOn = !midi.traceOn;
        midi.traceSeen.clear();
        U.store.set('midiTrace', midi.traceOn);
        this.openMidi();
      });
      on('midi-preset-go', () => {
        midi.applyPreset('mixtrackgo');
        U.toast('Mixtrack Go mapping loaded: ' + Object.keys(midi.map).length + ' controls', 'ok');
        this.openMidi();
      });
      on('midi-defaults', () => {
        midi.applyPreset('generic');
        U.toast('Generic preset loaded: 16 pads + 6 continuous controls', 'ok');
        this.openMidi();
      });
      on('midi-clear', () => {
        midi.clearAll();
        U.toast('MIDI bindings cleared');
        this.openMidi();
      });
      on('midi-import', () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xml,application/xml,text/xml';
        input.addEventListener('change', async () => {
          const file = input.files && input.files[0];
          if (!file) return;
          let text = '';
          try {
            text = await file.text();
          } catch (err) {
            U.toast('Could not read that file', 'bad');
            return;
          }
          const r = midi.importMixxx(text);
          if (r.error) {
            U.toast('Not a Mixxx mapping: ' + r.error, 'bad');
            return;
          }
          U.toast(
            r.mapped
              ? r.mapped + ' controls · ' + (r.ledCount || 0) + ' LEDs · ' +
                this.midi.unboundActions().length + ' actions still unbound'
              : (r.name || file.name) + ': no direct controls to import',
            r.mapped ? 'ok' : 'bad'
          );
          this.openMidi();
        });
        input.click();
      });
      on('midi-showall', () => {
        this.midiShowAll = true;
        this.openMidi();
      });
      on('midi-showless', () => {
        this.midiShowAll = false;
        this.openMidi();
      });
      U.$$('[data-learn]', document.getElementById('modal-body')).forEach((btn) => {
        btn.addEventListener('click', () => {
          midi.learn(null, btn.getAttribute('data-learn'));
          this.closeModal();
        });
      });
      U.$$('[data-unbind]', document.getElementById('modal-body')).forEach((btn) => {
        btn.addEventListener('click', () => {
          midi.unbind(btn.dataset.unbind);
          this.openMidi();
        });
      });
    }

    onMidiChange() {
      if (document.getElementById('modal').classList.contains('show') && document.getElementById('modal-title').textContent === 'MIDI controllers') {
        this.openMidi();
      }
    }

    /* -------------------------------------------------------------- global */

    bindGlobal() {
      const resume = () => this.engine.resume();
      window.addEventListener('pointerdown', resume);
      window.addEventListener('keydown', resume);

      // MIDI learn capture
      document.addEventListener(
        'click',
        (e) => {
          if (!this.midiLearnMode) return;
          const el = e.target.closest('[data-midi]');
          if (!el) return;
          e.preventDefault();
          e.stopPropagation();
          this.midi.learn(el, el.dataset.midi);
          const status = document.getElementById('learn-status');
          if (status) status.textContent = 'Waiting for: ' + el.dataset.midi;
        },
        true
      );

      // keyboard
      window.addEventListener('keydown', (e) => {
        if (e.target && /input|select|textarea/i.test(e.target.tagName)) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const deck = this.decks[this.activeDeck];
        const other = this.other(deck);
        let handled = true;
        const code = e.code;

        if (code === 'Space') {
          deck.toggle();
        } else if (code === 'KeyQ') {
          this.decks.A.toggle();
        } else if (code === 'KeyP') {
          this.decks.B.toggle();
        } else if (code === 'KeyZ') {
          this.cuePressed(this.decks.A);
        } else if (code === 'KeyS') {
          deck.syncTo(other);
        } else if (code === 'KeyL') {
          if (e.shiftKey) deck.exitLoop();
          else deck.loopBeats(1);
        } else if (code === 'KeyK') {
          deck.setKeylock(!deck.keylock);
        } else if (code === 'KeyC') {
          this.setCrossfader(this.crossfaderValue < 0.5 ? 1 : 0);
          if (this.xfader) this.xfader.set(this.crossfaderValue, true);
        } else if (code === 'KeyR') {
          this.toggleRecord();
        } else if (code === 'KeyA') {
          this.setActiveDeck('A');
        } else if (code === 'KeyB') {
          this.setActiveDeck('B');
        } else if (/^Digit[1-8]$/.test(code)) {
          const i = Number(code.slice(5)) - 1;
          if (e.shiftKey) deck.clearHotcue(i);
          else deck.triggerHotcue(i);
        } else if (code === 'ArrowLeft') {
          deck.seekBeats(e.shiftKey ? -16 : -4);
        } else if (code === 'ArrowRight') {
          deck.seekBeats(e.shiftKey ? 16 : 4);
        } else if (code === 'ArrowUp') {
          deck.setPitchPct(deck.pitchPct + 0.2);
        } else if (code === 'ArrowDown') {
          deck.setPitchPct(deck.pitchPct - 0.2);
        } else if (code === 'Slash') {
          this.cuePressed(this.decks.B);
        } else if (code === 'Escape') {
          this.closeModal();
        } else {
          handled = false;
        }
        if (handled) e.preventDefault();
      });

      // File drops. Pads and decks take their own drops; everything else lands in the
      // library, and the full-window overlay only appears over empty console space.
      const overlay = document.getElementById('drop-overlay');
      const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
      const hasTrack = (e) =>
        e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('application/x-tdj-track');
      const ownsDrop = (t) => !!(t && t.closest && t.closest('.spad, .deck'));
      const quietZone = (t) => !!(t && t.closest && t.closest('.spad, .deck, .library'));

      window.addEventListener('dragover', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        try {
          e.dataTransfer.dropEffect = 'copy';
        } catch (err) {}
        overlay.classList.toggle('show', !quietZone(e.target));
      });
      window.addEventListener('dragleave', (e) => {
        if (!e.relatedTarget) overlay.classList.remove('show');
      });
      window.addEventListener('drop', (e) => {
        overlay.classList.remove('show');
        if (!hasFiles(e) || hasTrack(e) || ownsDrop(e.target)) return;
        e.preventDefault();
        DJ.Library.collectDrop(e.dataTransfer)
          .then((files) => {
            if (files.length) this.library.addFiles(files);
            else U.toast('No audio or video in that drop', 'bad');
          })
          .catch(() => U.toast('Could not read that drop', 'bad'));
      });

      // keep canvases crisp
      let resizeTimer = 0;
      window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          this.applyUiZoom();
          ['A', 'B'].forEach((id) => {
            const deck = this.decks[id];
            if (!deck || !deck.ui) return;
            deck.ui.waveOverview.resize();
            deck.ui.waveZoom.resize();
            if (deck.ui.meter) deck.ui.meter.resize();
          });
          if (this.masterMeter) this.masterMeter.resize();
        }, 120);
      });
    }
  }

  // Every audio file below a picked folder handle, subfolders included.
  // Every file carries its path inside the folder, so a restored library row can
  // find its file again through the remembered directory handle.
  async function filesFromDirectory(dir, out, depth, prefix) {
    out = out || [];
    const base = prefix ? prefix + '/' : '';
    if (!dir || depth > 8 || out.length > 4000) return out;
    for await (const handle of dir.values()) {
      if (handle.kind === 'file') {
        try {
          const file = await handle.getFile();
          file.rel = base + file.name;
          out.push(file);
        } catch (err) {}
      } else if (handle.kind === 'directory') {
        await filesFromDirectory(handle, out, depth + 1, base + handle.name);
      }
    }
    return out;
  }

  window.addEventListener('DOMContentLoaded', () => {
    const app = new App();
    window.djApp = app;
    app.init();
  });

  DJ.App = App;
})();
