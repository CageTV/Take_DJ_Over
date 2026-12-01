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

      this.masterIn.connect(this.masterGain);
      this.masterGain.connect(this.masterPan);
      this.masterPan.connect(this.limiter);

      this.cueBus.connect(this.cueGain);
      this.cueGain.connect(this.cuePan);
      this.cuePan.connect(this.limiter);

      this.limiter.connect(this.masterAnalyser);
      this.masterAnalyser.connect(ctx.destination);
      this.masterAnalyser.connect(this.masterSplit);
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
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.masterPan.pan.setTargetAtTime(this.splitCue ? 1 : 0, t, 0.02);
      this.cuePan.pan.setTargetAtTime(this.splitCue ? -1 : 0, t, 0.02);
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
