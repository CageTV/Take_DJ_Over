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
      this.mainDeviceId = '';
      this.mainDeviceLabel = '';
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
      // What the cue bus is producing, read without changing the signal. Silent
      // here means PFL is off or the level is down and nothing is being sent;
      // live audio here with nothing in the headphones means the fault is
      // outside the app.
      this.cueMeter = ctx.createAnalyser();
      this.cueMeter.fftSize = 1024;
      this.cuePan.connect(this.cueMeter);
      // The cue bus leaves the app two ways: to the chosen output, or — only
      // while SPLIT CUE is switched on by hand — folded into the master so it
      // lands in one ear. Silent by default: PFL must never add itself to the
      // main output, which is what made cueing sound like a volume boost.
      this.cueToMaster = ctx.createGain();
      this.cueToMaster.gain.value = 0;
      this.cueStream = ctx.createMediaStreamDestination();

      // The controller's card is one device with two stereo pairs: 1-2 on the
      // main jack and 3-4 on the headphone jack. That is how Mixxx, Open Jockey
      // and Serato drive a controller's headphones, and Windows hands Chrome all
      // four channels of it, so the mix and the cue each keep a full stereo pair
      // with no second output and no panning of either one.
      this.cueJack = false;
      this.cueBridge = false;
      this.cueMerge = null;
      this.cueJackSwap = false;
      this._directOut = false;
      // What the device offered before anything was asked of it. Chrome can shrink
      // this reading once the destination has been set to a lower channel count,
      // so it is recorded here and used for every later switch, not re-read.
      this.maxChannels = 2;
      this.jackVerified = U.store.get('jackVerified', false) === true;
      try {
        const dest = ctx.destination;
        this.maxChannels = dest.maxChannelCount;
        // The Go is a four-output card and Windows hands Chrome all four
        // channels: master on 1-2, headphones on 3-4, exactly as Mixxx, Serato
        // and djay drive it. The pair is taken whenever it is there - this is
        // the normal route, not an experiment to be proved before use.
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
        this._directOut = true;
      }
      this.masterSplit.connect(this.masterL, 0);
      this.masterSplit.connect(this.masterR, 1);

      // Analyser taps must be pulled by something to be processed.
      this.meterSink = ctx.createGain();
      this.meterSink.gain.value = 0;
      this.meterSink.connect(ctx.destination);
      this.masterL.connect(this.meterSink);
      this.masterR.connect(this.meterSink);
      this.cueMeter.connect(this.meterSink);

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

    // dBFS of the cue bus, as the headphones would receive it.
    cueLevelDb() {
      if (!this.cueMeter) return -120;
      const buf = new Float32Array(this.cueMeter.fftSize);
      this.cueMeter.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      return rms > 0 ? 20 * Math.log10(rms) : -120;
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

    // Split cue is gone for good: it put the mix in one ear and PFL in the
    // other, and a one-eared output is never acceptable here. Both pairs stay
    // full stereo; the call is kept only so old call sites stay harmless.
    setSplitCue() {
      this.splitCue = false;
      this._routeCue(!!this.cueDeviceId);
    }

    /* ------------------------------------------------------ main output */

    // The master leaves through the AudioContext, so it follows Windows' default
    // device and no <audio> element can move it. setSinkId() moves the whole
    // context: the mix goes to the chosen card while the cue keeps its own route.
    // Without this, picking a desktop output anywhere changed nothing and the mix
    // stayed on whatever Windows had made default.
    async setMainDevice(id, label) {
      const ctx = this.ctx;
      if (!ctx) return false;
      if (typeof ctx.setSinkId !== 'function') {
        throw new Error('this browser cannot move the main output');
      }
      if (ctx.state !== 'running') {
        try {
          await ctx.resume();
        } catch (err) {
          /* the switch still applies once it runs */
        }
      }
      await ctx.setSinkId(id || '');
      this.mainDeviceId = id || '';
      this.mainDeviceLabel = label || '';
      U.store.set('mainDeviceId', this.mainDeviceId);
      U.store.set('mainDeviceLabel', this.mainDeviceLabel);
      // The device just chosen decides how many channels the master bus has. A
      // two-channel card means the pair route cannot run here, so it is handed
      // back to the stereo output instead of losing PFL in channels nobody reads.
      let max = this.maxChannels;
      try {
        max = ctx.destination.maxChannelCount || max;
      } catch (err) {
        /* keep the previous reading */
      }
      this.maxChannels = max;
      if (max < 4 && this.cueJack) this.setCueJack(false);
      this._routeCue(!!this.cueDeviceId);
      return true;
    }

    // Where the master is going now, as the browser sees it ('' = the default).
    mainSink() {
      return this.ctx ? this.ctx.sinkId || '' : '';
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

    // The card's second pair can be switched off while the app runs. That is the
    // way back when Windows offers four channels but never wires the headphone
    // pair: everything returns to the ordinary stereo output and split cue or a
    // second device takes over, without losing the loaded tracks.
    setCueJack(on) {
      const ctx = this.ctx;
      if (!ctx) return false;
      if (on) {
        if (this.cueJack) return true;
        // While the cue bridge carries the headphones, the in-browser pair must
        // stay off: on the Go's 3.1 layout it would fold PFL into the room.
        if (this.cueBridge) return false;
        let ok = false;
        try {
          if (this.maxChannels >= 4) {
            ctx.destination.channelCount = 4;
            ctx.destination.channelCountMode = 'explicit';
            ok = ctx.destination.channelCount === 4;
          }
        } catch (err) {
          ok = false;
        }
        if (!ok) return false;
        if (!this.cueMerge) {
          this.cueMerge = ctx.createChannelMerger(4);
          this.cueJackGain = ctx.createGain();
          this.cueJackGain.gain.value = 1;
          this.cueSplit = ctx.createChannelSplitter(2);
          this.cuePan.connect(this.cueJackGain);
          this.cueJackGain.connect(this.cueSplit);
        }
        this.cueMerge.connect(ctx.destination);
        if (this._directOut) {
          try {
            this.masterAnalyser.disconnect(ctx.destination);
          } catch (err) {}
          this._directOut = false;
        }
        this.cueJack = true;
        this._wireJack();
        this._routeCue(!!this.cueDeviceId);
        return true;
      }
      if (!this.cueJack) return false;
      try {
        this.masterSplit.disconnect(this.cueMerge);
      } catch (err) {}
      try {
        this.cueSplit.disconnect(this.cueMerge);
      } catch (err) {}
      try {
        this.cueMerge.disconnect(ctx.destination);
      } catch (err) {}
      // The destination keeps its channel count: dropping it can shrink what the
      // browser reports as available, which would block switching the pair back on.
      // Nothing feeds channels 3-4 once the merger is disconnected, so they are silent.
      this.cueJack = false;
      if (!this._directOut) {
        this.masterAnalyser.connect(ctx.destination);
        this._directOut = true;
      }
      this._routeCue(!!this.cueDeviceId);
      return true;
    }

    /* -------------------------------------------------------- cue bridge */

    // The Go's driver only takes its 3.1 layout and Chrome folds channels 3-4
    // into 1-2 on it, so the page cannot reach the headphone pair. The cue bus
    // is streamed to the launcher instead, which writes it into channels 3-4 in
    // the endpoint's own format. The card's in-browser pair is switched off so
    // nothing of the cue can fold into the room.
    async setCueBridge(on) {
      const ctx = this.ctx;
      if (!ctx) return false;
      if (!on) {
        if (this.cueTap) {
          try { this.cueTap.port.postMessage({ stop: true }); } catch (err) {}
          try { this.cuePan.disconnect(this.cueTap); } catch (err) {}
          try { this.cueTap.disconnect(); } catch (err) {}
          this.cueTap = null;
        }
        if (this.cueWorker) {
          try { this.cueWorker.postMessage({ close: true }); } catch (err) {}
          setTimeout(() => { try { this.cueWorker && this.cueWorker.terminate(); } catch (err) {} }, 300);
        }
        this.cueWorker = null;
        this.cueBridge = false;
        return true;
      }
      if (this.cueBridge) return true;
      if (this.cueJack) this.setCueJack(false);
      await ctx.audioWorklet.addModule('js/worklets/cue-tap.js');
      const node = new AudioWorkletNode(ctx, 'cue-tap', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'discrete',
      });
      this.cuePan.connect(node);
      node.connect(this.meterSink);
      const worker = new Worker('js/cue-worker.js');
      const chan = new MessageChannel();
      node.port.postMessage({ port: chan.port1 }, [chan.port1]);
      worker.postMessage({ port: chan.port2 }, [chan.port2]);
      this.cueTap = node;
      this.cueWorker = worker;
      const result = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ ok: false, text: 'no answer from the launcher in 20 s' }), 20000);
        worker.onmessage = (e) => {
          const d = e.data || {};
          if (d.state === 'msg' && /^READY/.test(d.text)) {
            clearTimeout(timer);
            resolve({ ok: true, text: d.text });
          } else if (d.state === 'msg' && /^FAIL/.test(d.text)) {
            clearTimeout(timer);
            resolve({ ok: false, text: d.text });
          } else if (d.state === 'closed') {
            clearTimeout(timer);
            resolve({ ok: false, text: this.cueBridge ? 'connection closed' : 'launcher refused the connection' });
            if (this.cueBridge) {
              this.cueBridge = false;
              if (typeof this.onCueBridgeLost === 'function') this.onCueBridgeLost();
            }
          }
        };
        worker.postMessage({ url: 'ws://' + location.host + '/cue?rate=' + Math.round(ctx.sampleRate) });
      });
      this.cueBridgeInfo = result.text;
      if (!result.ok) {
        await this.setCueBridge(false);
        return false;
      }
      this.cueBridge = true;
      return true;
    }

    // A tone on each route, so every socket can be told apart by ear without
    // loading a track. 440 Hz follows the master, 880 Hz follows the cue, wherever
    // the cue is going: the card's second pair, a chosen output, or split cue.
    // Windows can hand the browser four channels that are not two stereo pairs:
    // a 4.0 endpoint with a centre and a sub folds channels 3-4 back into the
    // main pair, so the H socket sounds exactly like the main output. Nothing in
    // the browser can read that layout, so the pair stays unused until it is heard.
    setJackVerified(on) {
      // Wording only: the pair is engaged whenever the endpoint offers four
      // channels, so a "not heard" answer must never switch the jack off.
      this.jackVerified = !!on;
      U.store.set('jackVerified', this.jackVerified);
      return this.jackVerified;
    }

    playJackTest() {
      const ctx = this.ctx;
      if (!ctx) return null;
      const t = ctx.currentTime;
      const swap = !!this.cueJackSwap;
      const tone = (freq, dest, ins) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.08, t + 0.03);
        g.gain.setValueAtTime(0.08, t + 0.9);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
        osc.connect(g);
        if (ins) ins.forEach((i) => g.connect(dest, 0, i));
        else g.connect(dest);
        osc.start(t);
        osc.stop(t + 1.15);
        osc.onended = () => {
          try {
            g.disconnect();
          } catch (err) {}
        };
      };
      const where = { main: this.cueMerge ? (swap ? 'pair 2' : 'pair 1') : 'the one pair', cue: null, cueFreq: 880 };
      if (this.cueMerge) {
        tone(440, this.cueMerge, swap ? [2, 3] : [0, 1]);
        tone(880, this.cueMerge, swap ? [0, 1] : [2, 3]);
        where.cue = swap ? 'pair 1' : 'pair 2';
      } else {
        tone(440, ctx.destination);
        if (this.cueBridge) {
          tone(880, this.cuePan);
          where.cue = 'the Go headphone jack (cue bridge)';
        } else if (this.cueDeviceId) {
          tone(880, this.cueStream);
          where.cue = this.cueDeviceLabel || 'the chosen output';
        } else if (this.splitCue) {
          tone(880, this.cueBus);
          where.cue = 'the left ear (split cue)';
        }
      }
      return where;
    }

    _routeCue(toDevice) {
      this.cueToDevice = !!toDevice;
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      // PFL never joins the master, by any route. The cue leaves on the card's
      // headphone pair, or on a chosen output, and nowhere else, so a cued deck
      // can never appear in the room at any level or on any side.
      if (this.cueJackGain) this.cueJackGain.gain.setTargetAtTime(toDevice ? 0 : 1, t, 0.02);
      // Master and cue are stereo at all times. Nothing here pans either one,
      // and the cue is never folded into the master: PFL is a listen-only tap on
      // its own pair, so cueing can never make the room louder or put one deck
      // in one ear.
      this.cueToMaster.gain.setTargetAtTime(0, t, 0.02);
      this.masterPan.pan.setTargetAtTime(0, t, 0.02);
      this.cuePan.pan.setTargetAtTime(0, t, 0.02);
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
