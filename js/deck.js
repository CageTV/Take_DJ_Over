/* A single deck: transport, tempo/keylock, loops, hot cues, EQ, filter and FX. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  // A DJ EQ is played as a hard kill at the far left, flat at the centre detent
  // and a modest boost at the far right. -60 dB is silence in practice, +12 dB is
  // the range a club mixer offers, and the master limiter catches the sum of both
  // decks boosting at once.
  function eqDbFor(v) {
    v = U.clamp(v, 0, 1);
    if (v < 0.01) return -Infinity;
    if (v < 0.5) return -60 * Math.pow((0.5 - v) / 0.5, 2);
    return 12 * Math.pow((v - 0.5) / 0.5, 2);
  }

  DJ.PAD_COLORS = ['#23d5ee', '#7c8cff', '#f45fb0', '#f5b843', '#35d39b', '#4ea8ff', '#ff7a6b', '#c084fc'];

  class Deck {
    constructor(app, id) {
      this.app = app;
      this.id = id;
      this.engine = app.engine;
      this.track = null;
      this.buffer = null;
      this.duration = 0;
      this.bpm = 0;
      this.firstBeat = 0;
      this.playing = false;
      this.rate = 1;
      // PadFX brake and scale bend the speed on top of the fader, never moving it.
      this.fxRate = 1;
      this._roll = null;
      this.pitchPct = 0;
      this.pitchRange = 8;
      this.keylock = false;
      // Vinyl mode on = the platter can be grabbed and scratched (SHIFT + LOAD B
      // on the Mixtrack Go switches it for both decks).
      this.vinylMode = true;
      this.segPos = 0;
      this.segTime = 0;
      this.segRate = 1;
      this.src = null;
      this.srcGainNode = null;
      this.loop = { active: false, start: 0, end: 0, beats: 0 };
      this.hotcues = new Array(8).fill(null);
      this.cuePoint = 0;
      this.savedCue = 0;
      this.scratching = false;
      this._taps = [];
      this._loopIn = null;
      this._buildNodes();
    }

    /* ------------------------------------------------------------- graph */

    _buildNodes() {
      const ctx = this.engine.ctx;
      this.srcGain = ctx.createGain();
      this.trim = ctx.createGain();
      this.trim.gain.value = 1;

      this.eq = {
        high: ctx.createBiquadFilter(),
        mid: ctx.createBiquadFilter(),
        low: ctx.createBiquadFilter(),
      };
      // VirtualDJ's 3-band defaults: bass shelf at 200 Hz, presence at 1.5 kHz and
      // the treble shelf at 6.5 kHz.
      this.eq.high.type = 'highshelf';
      this.eq.high.frequency.value = 6500;
      this.eq.mid.type = 'peaking';
      this.eq.mid.frequency.value = 1500;
      this.eq.mid.Q.value = 0.9;
      this.eq.low.type = 'lowshelf';
      this.eq.low.frequency.value = 200;

      this.filterLP = ctx.createBiquadFilter();
      this.filterLP.type = 'lowpass';
      this.filterLP.frequency.value = 21000;
      this.filterLP.Q.value = 0.7;

      this.filterHP = ctx.createBiquadFilter();
      this.filterHP.type = 'highpass';
      this.filterHP.frequency.value = 20;
      this.filterHP.Q.value = 0.7;

      this.fx = new DJ.FXUnit(ctx);
      // Crossfader FX, on its own unit and silent until the crossfader asks for
      // it: the deck a fader is leaving can drain through an effect without
      // disturbing that deck's own FX or the cue tap, which is taken earlier.
      this.fadeFx = new DJ.FXUnit(ctx);
      this.fadeFx.setType('DELAY');
      this.fadeFx.setAmount(0);

      this.chGain = ctx.createGain();
      this.chGain.gain.value = 0.8;
      this.xfGain = ctx.createGain();
      this.xfGain.gain.value = 1;
      this.cueSend = ctx.createGain();
      this.cueSend.gain.value = 0;

      this.meterSplit = ctx.createChannelSplitter(2);
      this.meterL = ctx.createAnalyser();
      this.meterR = ctx.createAnalyser();
      this.meterL.fftSize = 1024;
      this.meterR.fftSize = 1024;

      // source -> [keylock] -> trim -> EQ -> filter -> FX -> channel -> crossfader
      if (this.engine.pitchAvailable) {
        try {
          this.pitchNode = new AudioWorkletNode(ctx, 'pitch-shift', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            channelCount: 2,
            channelCountMode: 'explicit',
          });
          this.pitchNode.parameters.get('bypass').value = 1;
          this.srcGain.connect(this.pitchNode);
          this.pitchNode.connect(this.trim);
        } catch (err) {
          console.warn('[deck] keylock node failed:', err && err.message);
          this.pitchNode = null;
          this.srcGain.connect(this.trim);
        }
      } else {
        this.srcGain.connect(this.trim);
      }

      // Vocal split between trim and EQ. A true stem split needs a model, so this
      // is centre/side work, but each button is tuned to read the right way:
      //   ACAPELLA      the centre channel on its own, band-limited to the vocal
      //                 range, so the kick, bass and cymbals around it fall away.
      //   INSTRUMENTAL  the centre (where a lead vocal sits) cancelled, with the
      //                 bottom end lifted back out of it so the track keeps its
      //                 low end instead of going thin and phasey.
      this.stemMode = 'off';
      this.stemDry = ctx.createGain();
      this.stemDry.gain.value = 1;
      this.stemSplit = ctx.createChannelSplitter(2);
      this.stemMid = ctx.createGain();
      this.stemMid.gain.value = 0.5;
      this.stemSide = ctx.createGain();
      this.stemSide.gain.value = 0.5;
      this.stemSideR = ctx.createGain();
      // -1, not -0.5: stemSide already applies its own 0.5 to both inputs, so
      // anything else here leaves the centre only partly cancelled.
      this.stemSideR.gain.value = -1;
      this.stemMerge = ctx.createChannelMerger(2);
      this.stemSum = ctx.createGain();

      // ACAPELLA: centre only, band-passed to the vocal range.
      this.stemAcapHP = ctx.createBiquadFilter();
      this.stemAcapHP.type = 'highpass';
      this.stemAcapHP.frequency.value = 170;
      this.stemAcapHP.Q.value = 0.7;
      this.stemAcapLP = ctx.createBiquadFilter();
      this.stemAcapLP.type = 'lowpass';
      this.stemAcapLP.frequency.value = 7000;
      this.stemAcapLP.Q.value = 0.7;
      this.stemAcap = ctx.createGain();
      this.stemAcap.gain.value = 0;

      // INSTRUMENTAL: sides only, plus the low end taken back out of the centre.
      this.stemInst = ctx.createGain();
      this.stemInst.gain.value = 0;
      // Two stages, so what is put back is really only the bottom end: one
      // 110 Hz pole would still leak a low vocal into the instrumental.
      this.stemBassLP = ctx.createBiquadFilter();
      this.stemBassLP.type = 'lowpass';
      this.stemBassLP.frequency.value = 110;
      this.stemBassLP.Q.value = 0.7;
      this.stemBassLP2 = ctx.createBiquadFilter();
      this.stemBassLP2.type = 'lowpass';
      this.stemBassLP2.frequency.value = 110;
      this.stemBassLP2.Q.value = 0.7;
      this.stemBass = ctx.createGain();
      this.stemBass.gain.value = 0;

      // Stems+FX GO. The manual's page splits the track into vocals, melody,
      // bass and drums; a separation model cannot run over a loaded track in a
      // web page, so each stem is a band of the deck instead, on its own level
      // and with its own effect unit. The bands are 2nd-order Butterworth
      // pairs, which add back flat, and the bank only leaves its silence once a
      // stem is pulled or treated - until then the deck plays as it was loaded.
      this.stemMutes = { vocals: false, melody: false, bass: false, drums: false };
      this.bankSum = ctx.createGain();
      this.bankOut = ctx.createGain();
      this.bankOut.gain.value = 0;
      this.stemBands = {};
      const STEM_HZ = { vocals: [1200, 5000], melody: [180, 1200], bass: [0, 180], drums: [5000, 0] };
      Object.keys(STEM_HZ).forEach((name) => {
        const filters = [];
        // Two cascaded Butterworth stages make a 4th-order Linkwitz-Reilly
        // slope: its low and high sides add back flat through the crossover, so
        // the four bands with nothing pulled are the track, not a coloured copy
        // of it. A single 2nd-order pair cancels at each split instead.
        const stage = (type, hz) => {
          for (let i = 0; i < 2; i++) {
            const f = ctx.createBiquadFilter();
            f.type = type;
            f.frequency.value = hz;
            // Web Audio reads Q in dB for a low or high pass: -3.01 dB is a
            // Butterworth Q of 0.7071, which is what makes the pair flat.
            f.Q.value = -3.0103;
            filters.push(f);
          }
        };
        const [hpHz, lpHz] = STEM_HZ[name];
        if (hpHz) stage('highpass', hpHz);
        if (lpHz) stage('lowpass', lpHz);
        for (let i = 1; i < filters.length; i++) filters[i - 1].connect(filters[i]);
        const fx = new DJ.FXUnit(ctx);
        const gain = ctx.createGain();
        gain.gain.value = 1;
        this.trim.connect(filters[0]);
        filters[filters.length - 1].connect(fx.input);
        fx.output.connect(gain);
        gain.connect(this.bankSum);
        this.stemBands[name] = { filters, fx, gain };
      });
      this.bankSum.connect(this.bankOut);
      this.bankOut.connect(this.stemSum);

      this.trim.connect(this.stemDry);
      this.stemDry.connect(this.stemSum);
      this.trim.connect(this.stemSplit);
      this.stemSplit.connect(this.stemMid, 0);
      this.stemSplit.connect(this.stemMid, 1);
      this.stemSplit.connect(this.stemSide, 0);
      this.stemSplit.connect(this.stemSideR, 1);
      this.stemSideR.connect(this.stemSide);

      this.stemMid.connect(this.stemAcapHP);
      this.stemAcapHP.connect(this.stemAcapLP);
      this.stemAcapLP.connect(this.stemAcap);
      this.stemMid.connect(this.stemBassLP);
      this.stemBassLP.connect(this.stemBassLP2);
      this.stemBassLP2.connect(this.stemBass);
      this.stemSide.connect(this.stemInst);
      // What comes out of the split is mono, so it goes to both ears.
      [this.stemAcap, this.stemInst, this.stemBass].forEach((node) => {
        node.connect(this.stemMerge, 0, 0);
        node.connect(this.stemMerge, 0, 1);
      });
      this.stemMerge.connect(this.stemSum);
      this.stemSum.connect(this.eq.low);
      this.eq.low.connect(this.eq.mid);
      this.eq.mid.connect(this.eq.high);
      this.eq.high.connect(this.filterLP);
      this.filterLP.connect(this.filterHP);
      this.filterHP.connect(this.fx.input);
      this.fx.output.connect(this.chGain);
      this.chGain.connect(this.xfGain);
      // PFL never takes a deck out of the master: cueing is a listen-only tap,
      // so the room keeps hearing exactly what the faders and crossfader say.
      this.xfGain.connect(this.fadeFx.input);
      this.fadeFx.output.connect(this.engine.masterIn);
      // PFL/cue is tapped before the channel fader, like a real mixer: a deck that
      // is faded out still plays in the headphones, which is the whole point of
      // cueing the next track before you bring it in.
      this.fx.output.connect(this.cueSend);
      this.cueSend.connect(this.engine.cueBus);

      // A deck can also leave on its own stereo pair, on any output the browser
      // can address. The tap decides what that pair carries, following openDJ's
      // deck routes: clean is after tempo and key lock but before EQ, filter and
      // FX; pre-fader is what PFL hears; post-fader is what the deck adds to the
      // master. Nothing here is connected until a tap is chosen.
      this.outStream = ctx.createMediaStreamDestination();
      this.outTap = 'pre';
      this.outTapNode = null;
      this.outDeviceId = '';
      this.outDeviceLabel = '';
      this.outEl = null;
      this.chGain.connect(this.meterSplit);
      this.meterSplit.connect(this.meterL, 0);
      this.meterSplit.connect(this.meterR, 1);
      this.meterL.connect(this.engine.meterSink);
      this.meterR.connect(this.engine.meterSink);
    }

    /* ----------------------------------------------------------- loading */

    load(track) {
      this._retireSource(0.01);
      this.playing = false;
      this.scratching = false;
      this.track = track;
      this.buffer = track.buffer;
      this.duration = track.buffer.duration;
      this.bpm = track.bpm || 0;
      this.firstBeat = track.firstBeat || 0;
      this.cuePoint = 0;
      this.hotcues = new Array(8).fill(null);
      this.loop = { active: false, start: 0, end: 0, beats: 0 };
      this._loopIn = null;
      this.rate = 1;
      this.fxRate = 1;
      clearInterval(this._fxRamp);
      this._fxRamp = null;
      this._roll = null;
      this.pitchPct = 0;
      this.segPos = 0;
      this.segTime = this.engine.ctx.currentTime;
      this._loadState();
      this.fx.setBpm(this.bpm || 120);
      this.fadeFx.setBpm(this.bpm || 120);
      this.clearStems();
      this.app.onDeckLoaded(this);
    }

    unload() {
      this.pause();
      this.track = null;
      this.buffer = null;
      this.duration = 0;
      this.bpm = 0;
      this.firstBeat = 0;
      this.cuePoint = 0;
      this.segPos = 0;
      this.hotcues = new Array(8).fill(null);
      this.loop = { active: false, start: 0, end: 0, beats: 0 };
      this._loopIn = null;
      this._roll = null;
      this.fxRate = 1;
      clearInterval(this._fxRamp);
      this._fxRamp = null;
      this.app.onDeckState(this);
    }

    /* --------------------------------------------------------- transport */

    get beatLen() {
      return this.bpm ? 60 / this.bpm : 0;
    }

    get effectiveBpm() {
      return this.bpm * this.rate;
    }

    get loaded() {
      return !!this.buffer;
    }

    get position() {
      if (!this.buffer) return 0;
      if (!this.playing) return this.segPos;
      const t = this.engine.ctx.currentTime;
      const dt = Math.max(0, t - this.segTime);
      let p = this.segPos + dt * this.segRate;
      if (this.loop.active && this.loop.end > this.loop.start) {
        const len = this.loop.end - this.loop.start;
        if (p > this.loop.end) p = this.loop.start + ((p - this.loop.start) % len);
      }
      return Math.min(p, this.duration);
    }

    async play() {
      if (!this.buffer || this.playing) return this.playing;
      await this.engine.resume();
      let pos = this.segPos;
      if (this.loop.active && (pos < this.loop.start || pos >= this.loop.end - 0.01)) pos = this.loop.start;
      if (pos >= this.duration - 0.02) pos = 0;
      this._startSource(pos, true);
      this.playing = true;
      this.app.onDeckState(this);
      return true;
    }

    pause() {
      if (!this.playing) return;
      const pos = this.position;
      this.playing = false;
      this.segPos = pos;
      this._retireSource(0.015);
      this.app.onDeckState(this);
    }

    toggle() {
      if (!this.buffer) {
        U.toast('Load a track on deck ' + this.id + ' first', 'bad');
        return;
      }
      if (this.playing) this.pause();
      else this.play();
    }

    seek(pos) {
      if (!this.buffer) return;
      pos = U.clamp(pos, 0, Math.max(0, this.duration - 0.005));
      if (this.playing) this._startSource(pos, false);
      else {
        this.segPos = pos;
        this.segTime = this.engine.ctx.currentTime;
      }
      this.app.onDeckState(this);
    }

    seekBeats(n) {
      if (!this.bpm) {
        this.seek(this.position + n * 0.5);
        return;
      }
      this.seek(this.position + n * this.beatLen);
    }

    _startSource(offset, fadeIn) {
      const ctx = this.engine.ctx;
      const t0 = ctx.currentTime;
      if (this.src) {
        const old = this.src;
        const oldGain = this.srcGainNode;
        try {
          oldGain.gain.cancelScheduledValues(t0);
          oldGain.gain.setValueAtTime(oldGain.gain.value, t0);
          oldGain.gain.linearRampToValueAtTime(0, t0 + 0.012);
          old.stop(t0 + 0.03);
        } catch (err) {}
        setTimeout(() => {
          try {
            old.disconnect();
            oldGain.disconnect();
          } catch (err) {}
        }, 120);
      }

      const src = ctx.createBufferSource();
      src.buffer = this.buffer;
      src.playbackRate.value = this.segRate;
      if (this.loop.active) {
        src.loop = true;
        src.loopStart = this.loop.start;
        src.loopEnd = this.loop.end;
      }
      const g = ctx.createGain();
      const start = t0 + (fadeIn ? 0.012 : 0.002);
      if (fadeIn) {
        g.gain.setValueAtTime(0, start);
        g.gain.linearRampToValueAtTime(1, start + 0.015);
      } else {
        g.gain.value = 1;
      }
      src.connect(g);
      g.connect(this.srcGain);
      src.start(start, U.clamp(offset, 0, Math.max(0, this.duration - 0.002)));
      src.onended = () => {
        if (this.src === src) {
          this.src = null;
          this.playing = false;
          this.segPos = this.duration;
          this.app.onDeckState(this);
        }
      };
      this.src = src;
      this.srcGainNode = g;
      this.segPos = offset;
      this.segTime = start;
      this.segRate = (this.rate || 1) * (this.fxRate || 1);
    }

    _retireSource(fade) {
      if (!this.src) return;
      const ctx = this.engine.ctx;
      const t0 = ctx.currentTime;
      const src = this.src;
      const g = this.srcGainNode;
      this.src = null;
      this.srcGainNode = null;
      try {
        src.onended = null;
        g.gain.cancelScheduledValues(t0);
        g.gain.setValueAtTime(g.gain.value, t0);
        g.gain.linearRampToValueAtTime(0, t0 + fade);
        src.stop(t0 + fade + 0.01);
      } catch (err) {}
      setTimeout(() => {
        try {
          src.disconnect();
          g.disconnect();
        } catch (err) {}
      }, 200);
    }

    /* -------------------------------------------------------------- tempo */

    setRate(rate, silent) {
      rate = U.clamp(rate, 0.25, 4);
      // The tempo has to be recorded even with no track loaded: the render loop
      // draws the pitch fader from pitchPct, so anything that skipped this line
      // had its fader pulled back to 0 % on the next frame — an empty deck
      // dragged the fader out from under the mouse and the controller.
      this.rate = rate;
      this.pitchPct = (rate - 1) * 100;
      if (!this.buffer) return;
      const pos = this.position;
      this.segRate = rate * (this.fxRate || 1);
      this.segPos = pos;
      this.segTime = this.engine.ctx.currentTime;
      if (this.src) {
        try {
          this.src.playbackRate.setTargetAtTime(rate, this.engine.ctx.currentTime, 0.012);
        } catch (err) {}
      }
      this.pitchPct = (rate - 1) * 100;
      this._applyKeylock();
      if (!silent) this.app.onDeckState(this);
    }

    setPitchPct(pct) {
      this.setRate(1 + pct / 100);
    }

    // SHIFT + SYNC on the Go (VirtualDJ calls it pitch_reset): back to the
    // track's own tempo, with the on-screen fader following it home.
    resetPitch() {
      if (!this.buffer) return;
      this.setRate(1, true);
      if (this.ui && this.ui.pitchFader) this.ui.pitchFader.set(0);
      U.toast('Deck ' + this.id + ' tempo reset', 'ok');
      this.app.onDeckState(this);
    }

    bend(dir) {
      if (!this.playing || !this.src) return;
      const ctx = this.engine.ctx;
      const base = this.segRate;
      const target = U.clamp(base * (1 + dir * 0.06), 0.2, 4);
      this.src.playbackRate.setTargetAtTime(target, ctx.currentTime, 0.01);
      clearTimeout(this._bendTimer);
      this._bendTimer = setTimeout(() => {
        if (this.src) this.src.playbackRate.setTargetAtTime(base, ctx.currentTime, 0.03);
      }, 190);
    }

    setKeylock(on) {
      if (!this.pitchNode) {
        U.toast('Keylock needs the AudioWorklet — serve the app over http://', 'bad');
        this.keylock = false;
        return;
      }
      this.keylock = !!on;
      this._applyKeylock();
      this.app.onDeckState(this);
    }

    _applyKeylock() {
      if (!this.pitchNode) return;
      try {
        const semis = this.keylock ? U.clamp(-12 * Math.log2(this.rate || 1), -12, 12) : 0;
        this.pitchNode.parameters.get('semitones').value = semis;
        this.pitchNode.parameters.get('bypass').value = this.keylock && Math.abs(semis) > 0.01 ? 0 : 1;
      } catch (err) {}
    }

    setBpm(bpm) {
      if (!isFinite(bpm) || bpm <= 0) return;
      bpm = U.clamp(bpm, 40, 300);
      this.bpm = bpm;
      if (this.track) this.track.bpm = bpm;
      this.fx.setBpm(bpm);
      if (this.fadeFx) this.fadeFx.setBpm(bpm);
      if (this.stemBands) Object.keys(this.stemBands).forEach((k) => this.stemBands[k].fx.setBpm(bpm));
      if (this.loop.active && this.loop.beats) {
        const len = this.loop.beats * this.beatLen;
        this.loop.end = Math.min(this.duration, this.loop.start + len);
        this._applyLoop();
      }
      this._saveState();
      this.app.onDeckState(this);
    }

    nudgeGrid(dir) {
      if (!this.bpm) return;
      this.firstBeat = Math.max(0, this.firstBeat + dir * (this.beatLen / 8));
      if (this.track) this.track.firstBeat = this.firstBeat;
      this._saveState();
      this.app.onDeckState(this);
    }

    tapTempo() {
      const now = performance.now();
      if (this._taps.length && now - this._taps[this._taps.length - 1] > 2400) this._taps = [];
      this._taps.push(now);
      if (this._taps.length > 9) this._taps.shift();
      if (this._taps.length < 2) {
        U.toast('Tap again…');
        return;
      }
      const gaps = [];
      for (let i = 1; i < this._taps.length; i++) gaps.push(this._taps[i] - this._taps[i - 1]);
      gaps.sort((a, b) => a - b);
      const med = gaps[Math.floor(gaps.length / 2)];
      if (med > 120) this.setBpm(60000 / med);
    }

    nearestBeat(pos) {
      if (!this.bpm) return pos;
      const b = this.beatLen;
      return this.firstBeat + Math.round((pos - this.firstBeat) / b) * b;
    }

    get quantize() {
      return !!this.app.quantize;
    }

    syncTo(other) {
      if (!this.buffer || !other || !other.buffer || !other.bpm || !this.bpm) {
        U.toast('Sync needs two analysed tracks', 'bad');
        return false;
      }
      const target = other.effectiveBpm;
      const rate = U.clamp(target / this.bpm, 0.25, 4);
      this.setRate(rate, true);
      const ob = 60 / other.bpm;
      const oPhase = U.frac((other.position - other.firstBeat) / ob);
      const b = 60 / this.bpm;
      const beatsIn = (this.position - this.firstBeat) / b;
      const targetBeat = Math.round(beatsIn - oPhase) + oPhase;
      let pos = this.firstBeat + targetBeat * b;
      while (pos < 0) pos += b;
      this.seek(U.clamp(pos, 0, Math.max(0, this.duration - 0.05)));
      U.toast('Synced ' + this.id + ' → ' + other.id, 'ok');
      return true;
    }

    /* -------------------------------------------------------------- loops */

    _applyLoop() {
      if (!this.src) return;
      try {
        this.src.loop = this.loop.active;
        if (this.loop.active) {
          this.src.loopStart = this.loop.start;
          this.src.loopEnd = this.loop.end;
        }
      } catch (err) {}
    }

    loopBeats(beats) {
      if (!this.buffer) return;
      if (!this.bpm) {
        U.toast('No BPM — tap a tempo first', 'bad');
        return;
      }
      const len = beats * this.beatLen;
      let start = this.quantize ? this.nearestBeat(this.position) : this.position;
      if (start + len > this.duration) start = Math.max(0, this.duration - len);
      this.loop = { active: true, start, end: Math.min(this.duration, start + len), beats };
      this._loopIn = null;
      this._applyLoop();
      if (this.playing) this.seek(start);
      else this.segPos = start;
      this._saveState();
      this.app.onDeckState(this);
    }

    loopIn() {
      if (!this.buffer) return;
      this._loopIn = this.position;
      U.toast('Loop in @ ' + U.fmtClock(this._loopIn));
    }

    loopOut() {
      if (!this.buffer) return;
      const pos = this.position;
      const a = this._loopIn == null ? Math.max(0, pos - (this.beatLen || 1)) : this._loopIn;
      const start = Math.min(a, pos);
      const end = Math.max(a, pos);
      if (end - start < 0.03) {
        U.toast('Loop too short', 'bad');
        return;
      }
      this.loop = { active: true, start, end, beats: 0 };
      this._applyLoop();
      if (this.playing) this.seek(start);
      this._saveState();
      this.app.onDeckState(this);
    }

    exitLoop() {
      if (!this.loop.active) return;
      const { start, end } = this.loop;
      const pos = this.position;
      this.loop.active = false;
      this._loopIn = null;
      if (this.src) {
        try {
          this.src.loop = false;
        } catch (err) {}
      }
      this.seek(pos >= start && pos < end ? end : pos);
      this.app.onDeckState(this);
    }

    /* ----------------------------------------------------------- loop roll */

    // PadFX GO's Loop Roll: a loop that exists only while the pad does. On
    // release the deck jumps to where the track would have reached had the roll
    // never started, which is what keeps a mix on its grid.
    startLoopRoll(beats) {
      if (!this.buffer || !this.bpm || this._roll) return;
      const len = beats * this.beatLen;
      let start = this.quantize ? this.nearestBeat(this.position) : this.position;
      if (start + len > this.duration) start = Math.max(0, this.duration - len);
      this._roll = {
        loop: { active: this.loop.active, start: this.loop.start, end: this.loop.end, beats: this.loop.beats },
        at: this.engine.ctx.currentTime,
        from: start,
        rate: this.segRate || 1,
      };
      this.loop = { active: true, start, end: Math.min(this.duration, start + len), beats };
      this._applyLoop();
      if (this.playing) this.seek(start);
      else this.segPos = start;
      this.app.onDeckState(this);
    }

    endLoopRoll() {
      const roll = this._roll;
      if (!roll) return;
      this._roll = null;
      const elapsed = Math.max(0, this.engine.ctx.currentTime - roll.at);
      const resume = U.clamp(roll.from + elapsed * (roll.rate || 1), 0, Math.max(0, this.duration - 0.005));
      this.loop = roll.loop;
      this._applyLoop();
      this.seek(resume);
      this._saveState();
    }

    /* ------------------------------------------------- padfx brake & scale */

    // BrakeStart and ScaleDown ride on top of the pitch fader instead of moving
    // it: they scale the deck's own rate, so whichever way the fader was left,
    // the deck comes back to that tempo when the pad lets go.
    setFxRate(mult) {
      if (!this.buffer) return;
      const pos = this.position;
      this.fxRate = U.clamp(mult, 0.0625, 4);
      this.segRate = (this.rate || 1) * this.fxRate;
      this.segPos = pos;
      this.segTime = this.engine.ctx.currentTime;
      if (this.src) {
        try {
          this.src.playbackRate.setTargetAtTime(this.segRate, this.engine.ctx.currentTime, 0.02);
        } catch (err) {}
      }
    }

    rampFxRate(to, seconds, done) {
      clearInterval(this._fxRamp);
      const from = this.fxRate == null ? 1 : this.fxRate;
      const ms = Math.max(0, (seconds || 0) * 1000);
      const t0 = performance.now();
      if (!ms) {
        this.setFxRate(to);
        if (done) done();
        return;
      }
      this._fxRamp = setInterval(() => {
        const k = Math.min(1, (performance.now() - t0) / ms);
        this.setFxRate(from + (to - from) * k);
        if (k >= 1) {
          clearInterval(this._fxRamp);
          this._fxRamp = null;
          if (done) done();
        }
      }, 16);
    }

    halveLoop() {
      if (!this.loop.active) return;
      const len = Math.max(0.03, (this.loop.end - this.loop.start) / 2);
      this.loop.end = this.loop.start + len;
      this.loop.beats = this.bpm ? len / this.beatLen : 0;
      if (this.playing) this.seek(this.loop.start);
      this._applyLoop();
      this.app.onDeckState(this);
    }

    doubleLoop() {
      if (!this.loop.active) return;
      const len = Math.min(this.duration - this.loop.start, (this.loop.end - this.loop.start) * 2);
      this.loop.end = this.loop.start + len;
      this.loop.beats = this.bpm ? len / this.beatLen : 0;
      this._applyLoop();
      this.app.onDeckState(this);
    }

    /* ----------------------------------------------------------- hot cues */

    setHotcue(i, pos) {
      if (!this.buffer) return;
      let p = pos == null ? this.position : pos;
      if (this.quantize) p = this.nearestBeat(p);
      this.hotcues[i] = U.clamp(p, 0, this.duration);
      this._saveState();
      this.app.onDeckState(this);
    }

    triggerHotcue(i) {
      if (!this.buffer) return;
      if (this.hotcues[i] == null) {
        this.setHotcue(i);
        return;
      }
      this.seek(this.hotcues[i]);
    }

    clearHotcue(i) {
      this.hotcues[i] = null;
      this._saveState();
      this.app.onDeckState(this);
    }

    setCuePoint() {
      if (!this.buffer) return;
      this.cuePoint = this.position;
      this._saveState();
      this.app.onDeckState(this);
    }

    /* ------------------------------------------------------------ channel */

    setTrim(v) {
      const g = Math.pow(U.clamp(v, 0, 1), 2) * 1.4;
      this.trim.gain.setTargetAtTime(g, this.engine.ctx.currentTime, 0.02);
    }

    setChannel(v) {
      this.chGain.gain.setTargetAtTime(Math.pow(U.clamp(v, 0, 1), 2), this.engine.ctx.currentTime, 0.02);
    }

    setCrossfaderGain(g) {
      this.xfGain.gain.setTargetAtTime(U.clamp(g, 0, 1), this.engine.ctx.currentTime, 0.01);
    }

    // Fade FX: 0 leaves the deck alone, 1 is the effect at full strength. The
    // unit sits after the crossfader, so an effect can never lift a deck the
    // fader has taken out of the room back into it.
    setFadeFx(amount, spec) {
      if (!this.fadeFx) return;
      if (spec) {
        if (spec.type && this.fadeFx.type !== spec.type) this.fadeFx.setType(spec.type);
        if (spec.division && this.fadeFx.division !== spec.division) this.fadeFx.setDivision(spec.division);
      }
      const amt = U.clamp(amount || 0, 0, 1);
      if (this.fadeFxAmount === amt) return;
      this.fadeFxAmount = amt;
      this.fadeFx.setAmount(amt);
    }

    // Which point in the deck's chain feeds its own output.
    setOutTap(which) {
      const nodes = { clean: this.trim, pre: this.fx.output, post: this.fadeFx.output };
      const node = nodes[which];
      if (!node) return false;
      if (this.outTapNode) {
        try {
          this.outTapNode.disconnect(this.outStream);
        } catch (err) {}
      }
      this.outTapNode = node;
      this.outTap = which;
      node.connect(this.outStream);
      return true;
    }

    setOutDevice(id, label) {
      this.outDeviceId = id || '';
      this.outDeviceLabel = label || '';
      return true;
    }

    setCue(on) {
      this.cueOn = !!on;
      const t = this.engine.ctx.currentTime;
      // The cue send is tapped ahead of the channel fader and the crossfader, so
      // a deck that is faded out - or sitting on the far side of the crossfader -
      // still plays in the headphones, while the main output is left alone.
      this.cueSend.gain.setTargetAtTime(on ? 1 : 0, t, 0.02);
      this.app.onDeckState(this);
    }

    // Knob position -> band gain. The centre detent is 0 dB, the far left kills
    // the band. A killed band stays dead whatever the knob says, as on a mixer.
    setEQ(band, v) {
      const node = this.eq[band];
      if (!node) return;
      v = U.clamp(v, 0, 1);
      this.eqValues = this.eqValues || { high: 0.5, mid: 0.5, low: 0.5 };
      this.eqKilled = this.eqKilled || { high: false, mid: false, low: false };
      this.eqDb = this.eqDb || { high: 0, mid: 0, low: 0 };
      this.eqValues[band] = v;
      this.eqDb[band] = this.eqKilled[band] ? -Infinity : eqDbFor(v);
      const gain = this.eqDb[band] === -Infinity ? 0 : U.dbToGain(this.eqDb[band]);
      node.gain.setTargetAtTime(gain, this.engine.ctx.currentTime, 0.02);
    }

    // Right-clicking a band kills it; the same click brings it back. Its knob
    // position is kept, so restoring it returns the exact cut or boost.
    toggleEqKill(band) {
      if (!this.eq[band]) return false;
      this.eqKilled = this.eqKilled || { high: false, mid: false, low: false };
      this.eqKilled[band] = !this.eqKilled[band];
      const at = (this.eqValues && this.eqValues[band]) || 0.5;
      this.setEQ(band, at);
      U.toast(
        'Deck ' + this.id + ' ' + band.toUpperCase() + ' EQ ' + (this.eqKilled[band] ? 'killed' : 'back'),
        'ok'
      );
      return this.eqKilled[band];
    }

    setFilter(v) {
      v = U.clamp(v, -1, 1);
      const t = this.engine.ctx.currentTime;
      if (v < 0) {
        this.filterLP.frequency.setTargetAtTime(21000 * Math.pow(150 / 21000, -v), t, 0.02);
        this.filterHP.frequency.setTargetAtTime(20, t, 0.02);
      } else {
        this.filterLP.frequency.setTargetAtTime(21000, t, 0.02);
        this.filterHP.frequency.setTargetAtTime(20 * Math.pow(9000 / 20, v), t, 0.02);
      }
      this.filterValue = v;
    }

    /* --------------------------------------------------------- vocal split */

    // 'off' passes the track through untouched; 'acapella' keeps the centre
    // (where a lead vocal normally sits) and 'instrumental' keeps everything
    // panned away from it. Short cross-ramps, because a step would click.
    setStem(mode) {
      if (!this.stemSum) return false;
      mode = mode === 'acapella' || mode === 'instrumental' ? mode : 'off';
      this.stemMode = mode;
      this._routeStemPath();
      this.app.onDeckState(this);
      return true;
    }

    toggleStem(mode) {
      if (!this.buffer) {
        U.toast('Load a track on deck ' + this.id + ' first', 'bad');
        return;
      }
      const next = this.stemMode === mode ? 'off' : mode;
      this.setStem(next);
      U.toast(
        'Deck ' + this.id + ': ' +
          (next === 'acapella' ? 'ACAPELLA — vocal band of the centre, music cut' :
            next === 'instrumental' ? 'INSTRUMENTAL — vocal cancelled, music kept' : 'full track'),
        'ok'
      );
    }

    /* ------------------------------------------------------------ stems page */

    // The Stems+FX page only takes the deck off the dry path once a stem is
    // pulled or treated; until then the four-band bank stays silent and the
    // track plays exactly as it was loaded.
    stemsEngaged() {
      if (!this.stemBands) return false;
      const names = Object.keys(this.stemBands);
      if (names.some((k) => this.stemMutes[k])) return true;
      return names.some((k) => {
        const fx = this.stemBands[k].fx;
        return fx.type !== 'NONE' && fx.amount > 0.001;
      });
    }

    _routeStemPath() {
      if (!this.stemSum) return;
      const t = this.engine.ctx.currentTime;
      const ramp = (param, to) => {
        param.cancelScheduledValues(t);
        param.setValueAtTime(param.value, t);
        param.linearRampToValueAtTime(to, t + 0.04);
        param.setValueAtTime(to, t + 0.05);
      };
      const bank = this.stemsEngaged();
      ramp(this.bankOut.gain, bank ? 1 : 0);
      ramp(this.stemDry.gain, !bank && this.stemMode === 'off' ? 1 : 0);
      ramp(this.stemAcap.gain, !bank && this.stemMode === 'acapella' ? 1 : 0);
      ramp(this.stemInst.gain, !bank && this.stemMode === 'instrumental' ? 1 : 0);
      ramp(this.stemBass.gain, !bank && this.stemMode === 'instrumental' ? 1 : 0);
    }

    setStemMute(name, on) {
      const band = this.stemBands && this.stemBands[name];
      if (!band) return false;
      this.stemMutes[name] = !!on;
      band.gain.gain.setTargetAtTime(on ? 0 : 1, this.engine.ctx.currentTime, 0.012);
      this._routeStemPath();
      this.app.onDeckState(this);
      return true;
    }

    toggleStemMute(name) {
      if (!this.buffer) {
        U.toast('Load a track on deck ' + this.id + ' first', 'bad');
        return false;
      }
      this.setStemMute(name, !this.stemMutes[name]);
      return true;
    }

    stemFxOf(name) {
      return this.stemBands && this.stemBands[name] ? this.stemBands[name].fx : null;
    }

    // One band's own effect unit: the page's second row has to reach a single
    // stem, which is the whole point of Stems+FX.
    setStemFx(name, type, opts) {
      const band = this.stemBands && this.stemBands[name];
      if (!band) return false;
      opts = opts || {};
      if (opts.division != null) band.fx.setDivision(opts.division);
      band.fx.setBpm(this.bpm || 120);
      band.fx.setType(type);
      band.fx.setAmount(type === 'NONE' ? 0 : opts.amount != null ? opts.amount : 0.6);
      this._routeStemPath();
      this.app.onDeckState(this);
      return true;
    }

    clearStems() {
      if (!this.stemBands) return;
      Object.keys(this.stemBands).forEach((k) => {
        this.stemBands[k].fx.setType('NONE');
        this.stemBands[k].gain.gain.cancelScheduledValues(0);
        this.stemBands[k].gain.gain.value = 1;
        this.stemMutes[k] = false;
      });
      this._routeStemPath();
    }

    /* ------------------------------------------------------------- scratch */

    beginScratch() {
      if (!this.buffer) return false;
      this.scratching = true;
      this._scratchWasPlaying = this.playing;
      if (this.playing) this.pause();
      this._scratchPos = this.segPos;
      return true;
    }

    get scratchPos() {
      return this._scratchPos || this.segPos || 0;
    }

    scratchBy(delta) {
      if (!this.scratching) return;
      this.scratchTo(this.scratchPos + delta);
    }

    scratchTo(pos) {
      if (!this.buffer) return;
      pos = U.clamp(pos, 0, Math.max(0, this.duration - 0.01));
      const delta = pos - this._scratchPos;
      this.segPos = pos;
      this.segTime = this.engine.ctx.currentTime;
      if (Math.abs(delta) > 0.0004) this._grain(pos, delta);
      this._scratchPos = pos;
    }

    _grain(pos, delta) {
      const ctx = this.engine.ctx;
      const dur = U.clamp(Math.abs(delta) * 2.2, 0.035, 0.11);
      const rate = U.clamp(Math.abs(delta) / (dur * 0.45), 0.35, 2.6);
      const start = U.clamp(pos - dur * 0.45, 0, Math.max(0, this.duration - dur));
      const now = ctx.currentTime + 0.002;
      const s = ctx.createBufferSource();
      s.buffer = this.buffer;
      s.playbackRate.value = rate;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.9, now + dur * 0.25);
      g.gain.linearRampToValueAtTime(0.0001, now + dur);
      s.connect(g);
      g.connect(this.srcGain);
      s.start(now, start, dur);
      s.onended = () => {
        try {
          s.disconnect();
          g.disconnect();
        } catch (err) {}
      };
    }

    endScratch() {
      if (!this.scratching) return;
      this.scratching = false;
      this.segTime = this.engine.ctx.currentTime;
      if (this._scratchWasPlaying) this.play();
      else this.app.onDeckState(this);
    }

    /* --------------------------------------------------------- persistence */

    _stateKey() {
      return this.track && this.track.key ? 'track:' + this.track.key : null;
    }

    _saveState() {
      const key = this._stateKey();
      if (!key) return;
      U.store.set(key, {
        bpm: this.bpm,
        firstBeat: this.firstBeat,
        cuePoint: this.cuePoint,
        hotcues: this.hotcues,
        loop: this.loop.active ? this.loop : null,
      });
    }

    _loadState() {
      const key = this._stateKey();
      if (!key) return;
      const s = U.store.get(key, null);
      if (!s) return;
      if (s.bpm) this.bpm = s.bpm;
      if (typeof s.firstBeat === 'number') this.firstBeat = s.firstBeat;
      if (typeof s.cuePoint === 'number') this.cuePoint = s.cuePoint;
      if (Array.isArray(s.hotcues)) this.hotcues = s.hotcues.slice(0, 8);
      if (s.loop && s.loop.active && s.loop.end > s.loop.start) {
        this.loop = {
          active: true,
          start: s.loop.start,
          end: Math.min(s.loop.end, this.duration),
          beats: s.loop.beats || 0,
        };
      }
      if (this.bpm) this.fx.setBpm(this.bpm);
      if (this.bpm && this.fadeFx) this.fadeFx.setBpm(this.bpm);
      if (this.bpm && this.stemBands) {
        Object.keys(this.stemBands).forEach((k) => this.stemBands[k].fx.setBpm(this.bpm));
      }
    }
  }

  Deck.eqDb = eqDbFor;
  DJ.Deck = Deck;
})();
