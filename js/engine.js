/* Master bus, cue bus, split-cue routing, metering taps and WAV recording. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.ready = false;
      this.pitchAvailable = false;
      this.recorderAvailable = false;
      this.recording = false;
      this.splitCue = false;
      this.cueDeviceId = '';
      this.cueDeviceLabel = '';
      this.cueEl = null;
      this.cueLevel = 0.75;
      this.masterLevel = 0.85;
    }

    async init() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('Web Audio is not supported in this browser');
      const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));

      this.masterIn = ctx.createGain();

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = Math.pow(this.masterLevel, 2);

      this.limiter = ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -2;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.18;

      this.masterAnalyser = ctx.createAnalyser();
      this.masterAnalyser.fftSize = 2048;
      this.masterAnalyser.smoothingTimeConstant = 0.3;

      this.masterSplit = ctx.createChannelSplitter(2);
      this.masterL = ctx.createAnalyser();
      this.masterR = ctx.createAnalyser();
      this.masterL.fftSize = 1024;
      this.masterR.fftSize = 1024;

      this.masterPan = ctx.createStereoPanner();
      this.cueBus = ctx.createGain();
      this.cueGain = ctx.createGain();
      this.cueGain.gain.value = Math.pow(this.cueLevel, 2);
      this.cuePan = ctx.createStereoPanner();
      // The cue bus leaves the app two ways: to the chosen output, or — only
      // while SPLIT CUE is switched on by hand — folded into the master so it
      // lands in one ear. Silent by default: PFL must never add itself to the
      // main output, which is what made cueing sound like a volume boost.
      this.cueToMaster = ctx.createGain();
      this.cueToMaster.gain.value = 0;
      this.cueStream = ctx.createMediaStreamDestination();

      // The controller's card is one device with two stereo pairs: 1-2 on the
      // main jack and 3-4 on the headphone jack. That is how Mixxx, Open Jockey
      // and Serato drive a controller's headphones. Windows usually hands the
      // browser the first pair only, because the endpoint sits on a Stereo
      // speaker layout and Chrome then reports two channels; set the device to
      // Quadraphonic in mmsys.cpl and Chrome reports four, and the cue can leave
      // on the card's own headphone pair with no second output at all.
      this.cueJack = false;
      this.cueMerge = null;
      this.cueJackSwap = false;
      try {
        const dest = ctx.destination;
        if (dest.maxChannelCount >= 4) {
          dest.channelCount = 4;
          dest.channelCountMode = 'explicit';
          this.cueJack = dest.channelCount === 4;
        }
      } catch (err) {
        this.cueJack = false;
      }
      if (this.cueJack) {
        this.cueMerge = ctx.createChannelMerger(4);
        this.cueMerge.connect(ctx.destination);
      }

      this.masterIn.connect(this.masterGain);
      this.masterGain.connect(this.masterPan);
      this.masterPan.connect(this.limiter);

      this.cueBus.connect(this.cueGain);
      this.cueGain.connect(this.cuePan);
      this.cuePan.connect(this.cueToMaster);
      this.cueToMaster.connect(this.limiter);
      this.cueGain.connect(this.cueStream);
      if (this.cueMerge) {
        // Cue takes the second pair, through its own gain so a separately
        // chosen output can silence the card pair instead of doubling it, and
        // then through a splitter so each side lands on its own channel.
        this.cueJackGain = ctx.createGain();
        this.cueJackGain.gain.value = 1;
        this.cueSplit = ctx.createChannelSplitter(2);
        this.cuePan.connect(this.cueJackGain);
        this.cueJackGain.connect(this.cueSplit);
      }

      this.limiter.connect(this.masterAnalyser);
      this.masterAnalyser.connect(this.masterSplit);
      if (this.cueMerge) {
        this._wireJack();
      } else {
        this.masterAnalyser.connect(ctx.destination);
      }
      this.masterSplit.connect(this.masterL, 0);
      this.masterSplit.connect(this.masterR, 1);

      // Analyser taps must be pulled by something to be processed.
      this.meterSink = ctx.createGain();
      this.meterSink.gain.value = 0;
      this.meterSink.connect(ctx.destination);
      this.masterL.connect(this.meterSink);
      this.masterR.connect(this.meterSink);

      try {
        await ctx.audioWorklet.addModule('js/worklets/pitch-shift.js');
        this.pitchAvailable = true;
      } catch (err) {
        console.warn('[engine] keylock worklet unavailable:', err && err.message);
      }
      try {
        await ctx.audioWorklet.addModule('js/worklets/recorder.js');
        this.recorderAvailable = true;
      } catch (err) {
        console.warn('[engine] recorder worklet unavailable:', err && err.message);
      }

      this._routeCue(false);
      this.ready = true;
      return this;
    }

    async resume() {
      if (!this.ctx) return false;
      if (this.ctx.state !== 'running') {
        try {
          await this.ctx.resume();
        } catch (err) {
          /* still suspended */
        }
      }
      return this.ctx.state === 'running';
    }

    get latencyMs() {
      if (!this.ctx) return 0;
      const base = this.ctx.baseLatency || 0;
      const out = this.ctx.outputLatency || 0;
      return Math.round((base + out) * 1000);
    }

    setMaster(v) {
      this.masterLevel = U.clamp(v, 0, 1);
      if (!this.ctx) return;
      const g = Math.pow(this.masterLevel, 2);
      this.masterGain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.02);
    }

    setCue(v) {
      this.cueLevel = U.clamp(v, 0, 1);
      if (!this.ctx) return;
      this.cueGain.gain.setTargetAtTime(Math.pow(this.cueLevel, 2), this.ctx.currentTime, 0.02);
    }

    setSplitCue(on) {
      this.splitCue = !!on;
      this._routeCue(!!this.cueDeviceId);
    }

    /* ------------------------------------------------------- cue output */

    // Output devices the browser can reach. Labels stay blank until this origin
    // has been granted a device once, which is why pickCueDevice() offers the
    // browser's own picker when it has one.
    async outputs() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        return list.filter((d) => d.kind === 'audiooutput');
      } catch (err) {
        return [];
      }
    }

    // A controller's headphone jack shows up as its own playback device, so the
    // cue bus can leave on a different device from the master. One AudioContext
    // cannot address two devices, so the cue is handed to an <audio> element
    // playing this context's stream and that element is moved to the device.
    async setCueDevice(id, label) {
      if (!this.ctx) return false;
      if (!id) {
        this.cueDeviceId = '';
        this.cueDeviceLabel = '';
        if (this.cueEl) {
          try {
            this.cueEl.pause();
          } catch (err) {}
          try {
            this.cueEl.srcObject = null;
          } catch (err) {}
        }
        this._routeCue(false);
        return true;
      }
      if (!this.cueEl) {
        const el = document.createElement('audio');
        el.autoplay = true;
        el.setAttribute('playsinline', '');
        el.style.display = 'none';
        document.body.appendChild(el);
        this.cueEl = el;
      }
      if (typeof this.cueEl.setSinkId !== 'function') {
        throw new Error('this browser cannot send audio to a chosen output');
      }
      this.cueEl.srcObject = this.cueStream.stream;
      await this.cueEl.setSinkId(id);
      try {
        await this.cueEl.play();
      } catch (err) {
        this.cueDeviceId = '';
        this.cueDeviceLabel = '';
        this._routeCue(false);
        throw new Error('the headphone output would not start');
      }
      this.cueDeviceId = id;
      this.cueDeviceLabel = label || '';
      this._routeCue(true);
      return true;
    }

    /* --------------------------------------------------------- jack pair */

    // Master takes the card's first pair and the cue the second (1-2 = M,
    // 3-4 = H). Swapped flips them, for a card that is wired the other way.
    _wireJack() {
      const m = this.cueMerge;
      if (!m) return;
      try {
        this.masterSplit.disconnect(m);
      } catch (err) {}
      try {
        this.cueSplit.disconnect(m);
      } catch (err) {}
      const swap = !!this.cueJackSwap;
      this.masterSplit.connect(m, 0, swap ? 2 : 0);
      this.masterSplit.connect(m, 1, swap ? 3 : 1);
      this.cueSplit.connect(m, 0, swap ? 0 : 2);
      this.cueSplit.connect(m, 1, swap ? 1 : 3);
    }

    setJackSwap(on) {
      this.cueJackSwap = !!on;
      this._wireJack();
      return this.cueJackSwap;
    }

    // A tone on each pair, so the two sockets can be told apart by ear without
    // loading a track: 440 Hz on the master pair, 880 Hz on the cue pair.
    playJackTest() {
      const ctx = this.ctx;
      if (!ctx) return false;
      const t = ctx.currentTime;
      const swap = !!this.cueJackSwap;
      const tone = (freq, ins) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.08, t + 0.03);
        g.gain.setValueAtTime(0.08, t + 0.9);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
        osc.connect(g);
        if (this.cueMerge) ins.forEach((i) => g.connect(this.cueMerge, 0, i));
        else g.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 1.15);
        osc.onended = () => {
          try {
            g.disconnect();
          } catch (err) {}
        };
      };
      tone(440, swap ? [2, 3] : [0, 1]);
      if (this.cueMerge) tone(880, swap ? [0, 1] : [2, 3]);
      return !!this.cueMerge;
    }

    _routeCue(toDevice) {
      this.cueToDevice = !!toDevice;
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      // PFL never joins the master by itself. The cue only reaches the main
      // output when SPLIT CUE is switched on by hand, which is a monitoring
      // choice of its own: the mix goes to one ear and the cue to the other.
      // Left automatic, folding cue into master is what made a cued deck appear
      // in the room at full level, ignoring the crossfader.
      // The card's own headphone pair counts as a dedicated output: the cue is
      // already leaving on it, so split cue is not wanted and folding it into
      // the master would just double it.
      const dedicated = !!toDevice || !!this.cueJack;
      const split = !dedicated && !!this.splitCue;
      this.cueToMaster.gain.setTargetAtTime(split ? 1 : 0, t, 0.02);
      if (this.cueJackGain) this.cueJackGain.gain.setTargetAtTime(toDevice ? 0 : 1, t, 0.02);
      // Split cue only makes sense on a shared output: master hard right, cue
      // hard left. A dedicated cue output stays centred and split is ignored.
      this.masterPan.pan.setTargetAtTime(split ? 1 : 0, t, 0.02);
      this.cuePan.pan.setTargetAtTime(split ? -1 : 0, t, 0.02);
    }

    // ------------------------------------------------------------ recording

    async startRecording() {
      if (!this.recorderAvailable) throw new Error('recorder worklet unavailable');
      if (this.recording) return;
      const ctx = this.ctx;
      const node = new AudioWorkletNode(ctx, 'recorder', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      this.recChunksL = [];
      this.recChunksR = [];
      this.recFrames = 0;
      node.port.onmessage = (e) => {
        const d = e.data;
        if (!d || !d.l) return;
        this.recChunksL.push(d.l);
        this.recChunksR.push(d.r);
        this.recFrames += d.l.length;
      };
      this.limiter.connect(node);
      const sink = ctx.createGain();
      sink.gain.value = 0;
      node.connect(sink);
      sink.connect(ctx.destination);
      this.recNode = node;
      this.recSink = sink;
      this.recording = true;
    }

    async stopRecording() {
      if (!this.recording) return null;
      this.recording = false;
      const node = this.recNode;
      this.recNode = null;
      if (node) {
        try {
          node.port.onmessage = null;
          node.disconnect();
        } catch (err) {}
      }
      if (this.recSink) {
        try {
          this.recSink.disconnect();
        } catch (err) {}
        this.recSink = null;
      }
      await new Promise((r) => setTimeout(r, 140));
      const frames = this.recFrames | 0;
      if (!frames) return null;
      const L = new Float32Array(frames);
      const R = new Float32Array(frames);
      let off = 0;
      for (let i = 0; i < this.recChunksL.length; i++) {
        const l = this.recChunksL[i];
        L.set(l, off);
        R.set(this.recChunksR[i], off);
        off += l.length;
      }
      this.recChunksL = [];
      this.recChunksR = [];
      return U.encodeWav([L, R], this.ctx.sampleRate);
    }
  }

  DJ.AudioEngine = AudioEngine;
})();
