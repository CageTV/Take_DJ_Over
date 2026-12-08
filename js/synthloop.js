/* SYNTH loop maker: record layers of what you play, keep them as a short loop,
   put the loop on a remix pad. Also holds the shared loop-folding helper the
   studio uses to bounce clips to pads. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;
  const S = DJ.SynthEngine;
  const KEY = 'synthLoops';

  // A rendered stretch (the loop plus its ring-out) becomes a seamless loop buffer:
  // the ring-out is folded back onto the start and the level is set for a pad.
  DJ.foldLoop = function (ctx, raw, startFrame, lenSec) {
    const sr = raw.sampleRate;
    const n = Math.max(1, Math.round(lenSec * sr));
    const chs = Math.min(2, raw.numberOfChannels);
    const buf = ctx.createBuffer(2, n, sr);
    let peak = 0;
    for (let c = 0; c < 2; c++) {
      const src = raw.getChannelData(Math.min(c, chs - 1));
      const dst = buf.getChannelData(c);
      for (let i = 0; i < n; i++) dst[i] = src[startFrame + i] || 0;
      for (let i = startFrame + n; i < src.length; i++) dst[(i - startFrame - n) % n] += src[i];
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(dst[i]));
    }
    const g = peak > 0.0001 ? 0.85 / peak : 1;
    for (let c = 0; c < 2; c++) {
      const dst = buf.getChannelData(c);
      for (let i = 0; i < n; i++) dst[i] *= g;
    }
    return buf;
  };

  DJ.padFromBuffer = function (app, i, name, buffer) {
    const sp = app.sampler;
    if (!sp) return false;
    sp.stopPad(i);
    sp.pads[i] = { name, buffer, gain: 0.9, voice: null, trackId: 0 };
    sp.render();
    U.toast('Pad ' + (i + 1) + ' ← ' + name + '. Switch on LOOP in REMIX PADS to repeat it.', 'ok');
    return true;
  };

  DJ.bufferWav = function (buf) {
    const ch = [];
    for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
    return U.encodeWav(ch, buf.sampleRate);
  };

  const clone = (o) => JSON.parse(JSON.stringify(o));

  class SynthLooper {
    constructor(app, panel) {
      this.app = app;
      this.panel = panel;
      this.state = 'idle'; // idle | count | armed | rec
      this.mode = 'new'; // new | over
      this.t0 = 0;
      this.open = {};
      this.ev = [];
      this.loop = null; // { name, len, bpm, layers: [{patch, ev}] }
      this.buffer = null;
      this.preview = null;
      this.saved = U.store.get(KEY, {});
      this.cfg = Object.assign({ snap: true, click: false, count: true, quant: false, over: false, bpm: 120 }, U.store.get('synthLoopCfg', {}));
      this.el = null;
    }

    saveCfg() {
      U.store.set('synthLoopCfg', this.cfg);
    }

    mount(el) {
      this.el = el;
      el.innerHTML =
        '<button class="chip lp-rec" data-a="rec" title="Record a loop. Press, then play: with the click off the clock starts on your first note.">● REC LOOP</button>' +
        '<button class="chip" data-a="play" title="Hear the loop (press again to stop)">▶ PLAY</button>' +
        '<button class="chip" data-a="over" title="Layer: the next recording plays along with the loop and is added to it, one loop long">LAYER</button>' +
        '<button class="chip" data-a="undo" title="Remove the last layer">UNDO</button>' +
        '<button class="chip" data-a="click" title="Metronome in your headphones (the cue bus) while you record">CLICK</button>' +
        '<button class="chip" data-a="count" title="One bar of count-in before recording (with CLICK on)">COUNT-IN</button>' +
        '<button class="chip" data-a="quant" title="Snap the notes you play to 1/16 steps">QUANT</button>' +
        '<button class="chip" data-a="snap" title="Round the loop length up to whole beats (whole bars with CLICK) so it lands in time">SNAP</button>' +
        '<label class="lp-bpm" title="Tempo for the click and snapping. A loaded deck with a known BPM overrides it.">BPM<input data-r="bpm" type="number" min="50" max="220" step="1"></label>' +
        '<span class="lp-info" data-r="info">no loop yet</span><canvas class="lp-wave" data-r="wave" width="150" height="22"></canvas>' +
        '<span class="grow"></span>' +
        '<button class="chip" data-a="resound" title="Play the recorded notes again with the sound that is on the panel now (last layer)">RE-SOUND</button>' +
        '<button class="chip" data-a="wav" title="Save the loop as a WAV file">WAV</button>' +
        '<span class="lp-cap">TO PAD</span><span class="lp-pads" data-r="pads"></span>' +
        '<input data-r="name" type="text" maxlength="24" placeholder="loop name" title="Name for SAVE">' +
        '<button class="chip" data-a="save" title="Keep this loop in the app">SAVE</button>' +
        '<select data-r="list" title="Saved loops"></select>' +
        '<button class="chip" data-a="del" title="Delete the chosen saved loop">DEL</button>';
      const $ = (r) => el.querySelector('[data-r="' + r + '"]');
      this.info = $('info');
      this.wave = $('wave');
      this.nameIn = $('name');
      this.list = $('list');
      this.bpmIn = $('bpm');
      this.bpmIn.value = this.cfg.bpm;
      this.bpmIn.addEventListener('change', () => {
        this.cfg.bpm = U.clamp(Math.round(Number(this.bpmIn.value) || 120), 50, 220);
        this.bpmIn.value = this.cfg.bpm;
        this.saveCfg();
      });
      const pads = $('pads');
      for (let i = 0; i < 8; i++) {
        const b = document.createElement('button');
        b.className = 'chip lp-pad';
        b.textContent = String(i + 1);
        b.title = 'Put this loop on remix pad ' + (i + 1);
        b.addEventListener('click', () => this.toPad(i));
        pads.appendChild(b);
      }
      el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => this.act(b.dataset.a)));
      this.list.addEventListener('change', () => this.openSaved(this.list.value));
      this.fillList();
      this.paint();
    }

    act(a) {
      const flip = (k) => { this.cfg[k] = !this.cfg[k]; this.saveCfg(); this.paint(); };
      switch (a) {
        case 'rec': this.toggleRec(); break;
        case 'play': this.togglePlay(); break;
        case 'over': flip('over'); break;
        case 'click': flip('click'); break;
        case 'count': flip('count'); break;
        case 'quant': flip('quant'); break;
        case 'snap': flip('snap'); break;
        case 'undo': this.undo(); break;
        case 'resound': this.resound(); break;
        case 'wav': this.exportWav(); break;
        case 'save': this.save(); break;
        case 'del': this.del(); break;
      }
    }

    paint() {
      if (!this.el) return;
      const q = (a) => this.el.querySelector('[data-a="' + a + '"]');
      const rec = q('rec');
      rec.classList.toggle('on', this.state !== 'idle');
      rec.textContent = this.state === 'idle' ? (this.canLayer() ? '● REC LAYER' : '● REC LOOP')
        : this.state === 'count' ? '■ COUNTING IN…' : this.state === 'armed' ? '■ WAITING FOR A NOTE…' : '■ STOP';
      ['over', 'click', 'count', 'quant', 'snap'].forEach((k) => q(k).classList.toggle('on', !!this.cfg[k]));
      q('play').classList.toggle('on', !!this.preview);
      q('play').textContent = this.preview ? '■ STOP' : '▶ PLAY';
    }

    canLayer() {
      return !!(this.cfg.over && this.loop && this.buffer);
    }

    bpm() {
      const deck = this.app.decks && this.app.decks[this.app.activeDeck];
      if (deck && deck.loaded && deck.bpm) return deck.effectiveBpm || deck.bpm;
      return this.cfg.bpm;
    }

    hasGrid() {
      const deck = this.app.decks && this.app.decks[this.app.activeDeck];
      return !!(this.cfg.click || (deck && deck.loaded && deck.bpm));
    }

    lat() {
      const c = this.app.engine.ctx;
      return (c.outputLatency || 0) + (c.baseLatency || 0);
    }

    /* ---------------------------------------------------------- recording */

    toggleRec() {
      if (this.state !== 'idle') { this.finish(); return; }
      const eng = this.app.engine;
      if (!eng || !eng.ctx) return;
      eng.resume();
      this.stopPreview();
      this.ev = [];
      this.open = {};
      this.patchAtStart = clone(this.panel.patch);
      const ctx = eng.ctx;
      const perf = () => performance.now() / 1000;
      if (this.canLayer()) {
        // play the loop and record one full cycle along with it
        this.mode = 'over';
        const lead = 0.12;
        this.startPreview(ctx.currentTime + lead);
        this.t0 = perf() + lead + this.lat();
        this.state = 'rec';
        this.info.textContent = 'layer… ' + this.loop.len.toFixed(1) + ' s';
        clearTimeout(this.autoStop);
        this.autoStop = setTimeout(() => this.finish(), (this.loop.len + lead) * 1000);
      } else {
        this.mode = 'new';
        if (this.cfg.click) {
          const spb = 60 / this.bpm();
          const first = ctx.currentTime + 0.15;
          const count = this.cfg.count ? 4 : 0;
          this.startClick(first, spb);
          this.t0 = perf() + 0.15 + count * spb + this.lat();
          this.state = count ? 'count' : 'rec';
          if (count) {
            clearTimeout(this.countTimer);
            this.countTimer = setTimeout(() => { if (this.state === 'count') { this.state = 'rec'; this.paint(); } }, (0.15 + count * spb) * 1000);
          }
          this.info.textContent = count ? 'count-in…' : 'recording…';
        } else {
          this.state = 'armed';
          this.info.textContent = 'play something…';
        }
      }
      this.paint();
    }

    // called by the panel for every note, played or not
    note(on, n, vel) {
      if (this.state === 'idle' || this.state === 'count') return;
      const now = performance.now() / 1000;
      if (on) {
        if (this.state === 'armed') {
          this.state = 'rec';
          this.t0 = now;
          this.paint();
        }
        const e = { t: Math.max(0, now - this.t0), n, v: vel == null ? 0.8 : vel, d: 0 };
        this.open[n] = e;
        this.ev.push(e);
      } else if (this.open[n]) {
        this.open[n].d = Math.max(0.03, now - this.t0 - this.open[n].t);
        delete this.open[n];
      }
    }

    async finish() {
      clearTimeout(this.autoStop);
      clearTimeout(this.countTimer);
      this.stopClick();
      const wasRec = this.state === 'rec';
      const now = performance.now() / 1000;
      Object.keys(this.open).forEach((n) => { this.open[n].d = Math.max(0.03, now - this.t0 - this.open[n].t); });
      this.open = {};
      const mode = this.mode;
      this.state = 'idle';
      this.stopPreview();
      this.paint();
      if (!wasRec || !this.ev.length) {
        this.info.textContent = this.loop ? this.describe(this.loop) : 'no loop yet';
        return;
      }
      const bpm = this.bpm();
      const sixteenth = 60 / bpm / 4;
      let ev = this.ev;
      if (this.cfg.quant) {
        ev = ev.map((e) => {
          const t = Math.round(e.t / sixteenth) * sixteenth;
          const end = Math.max(t + sixteenth, Math.round((e.t + e.d) / sixteenth) * sixteenth);
          return { t, n: e.n, v: e.v, d: end - t };
        });
      }
      let loop;
      if (mode === 'over' && this.loop) {
        loop = this.loop;
        ev = ev.filter((e) => e.t < loop.len).map((e) => Object.assign({}, e, { d: Math.min(e.d, loop.len - e.t) }));
        if (!ev.length) { this.info.textContent = this.describe(loop); return; }
      } else {
        let len = Math.max(...ev.map((e) => e.t + e.d)) + 0.05;
        if (this.cfg.snap && this.hasGrid()) {
          const unit = (this.cfg.click ? 4 : 1) * 60 / bpm;
          len = Math.max(1, Math.ceil(len / unit - 0.02)) * unit;
        }
        loop = { name: this.nameIn.value.trim() || 'Synth loop', len, bpm: this.hasGrid() ? bpm : 0, layers: [] };
      }
      loop.layers.push({
        patch: this.patchAtStart,
        ev: ev.map((e) => ({ t: +e.t.toFixed(4), n: e.n, d: +e.d.toFixed(4), v: +e.v.toFixed(3) })),
      });
      this.loop = loop;
      await this.build();
    }

    undo() {
      if (!this.loop || !this.loop.layers.length) return;
      this.stopPreview();
      this.loop.layers.pop();
      if (!this.loop.layers.length) {
        this.loop = null;
        this.buffer = null;
        this.info.textContent = 'no loop yet';
        this.drawWave();
        this.paint();
        return;
      }
      this.build();
    }

    async resound() {
      if (!this.loop || !this.loop.layers.length) { U.toast('Record a loop first', 'bad'); return; }
      this.stopPreview();
      this.loop.layers[this.loop.layers.length - 1].patch = clone(this.panel.patch);
      await this.build();
      U.toast('Last layer re-rendered with the sound on the panel', 'ok');
    }

    describe(l) {
      const notes = l.layers.reduce((a, x) => a + x.ev.length, 0);
      return l.len.toFixed(2) + ' s · ' + notes + ' notes · ' + l.layers.length + (l.layers.length === 1 ? ' layer' : ' layers') + (l.bpm ? ' · ' + Math.round(l.bpm) + ' BPM' : '');
    }

    /* ---------------------------------------------------------- rendering */

    async build() {
      const l = this.loop;
      if (!l) return null;
      this.info.textContent = 'rendering…';
      const ctx = this.app.engine.ctx;
      const sr = ctx.sampleRate;
      const frames = Math.ceil((l.len + 1.5) * sr);
      const off = new OfflineAudioContext(2, frames, sr);
      l.layers.forEach((layer) => {
        const eng = new S(off, off.destination);
        eng.setAll(layer.patch);
        layer.ev.forEach((e) => eng.schedule(e.n, e.v, e.t, e.d));
      });
      const raw = await off.startRendering();
      this.buffer = DJ.foldLoop(ctx, raw, 0, l.len);
      this.info.textContent = this.describe(l);
      this.drawWave();
      this.paint();
      return this.buffer;
    }

    drawWave() {
      const cv = this.wave;
      if (!cv) return;
      const g = cv.getContext('2d');
      g.clearRect(0, 0, cv.width, cv.height);
      if (!this.buffer) return;
      const d = this.buffer.getChannelData(0);
      const w = cv.width, h = cv.height, step = Math.max(1, Math.floor(d.length / w));
      g.fillStyle = '#23d5ee';
      for (let x = 0; x < w; x++) {
        let pk = 0;
        for (let i = x * step; i < Math.min(d.length, (x + 1) * step); i += 8) pk = Math.max(pk, Math.abs(d[i]));
        const hh = Math.max(1, pk * h);
        g.fillRect(x, (h - hh) / 2, 1, hh);
      }
    }

    /* ------------------------------------------------------------ playback */

    startPreview(when) {
      const ctx = this.app.engine.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.buffer;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0.9;
      src.connect(gain);
      gain.connect(this.app.engine.masterIn);
      src.start(when || 0);
      this.preview = { src, gain };
    }

    togglePlay() {
      if (this.preview) { this.stopPreview(); return; }
      if (!this.buffer) { U.toast('Record a loop first', 'bad'); return; }
      this.app.engine.resume();
      this.startPreview(0);
      this.paint();
    }

    stopPreview() {
      const p = this.preview;
      if (!p) return;
      this.preview = null;
      const t = this.app.engine.ctx.currentTime;
      try {
        p.gain.gain.setTargetAtTime(0, t, 0.01);
        p.src.stop(t + 0.08);
      } catch (e) { /* already stopped */ }
      this.paint();
    }

    toPad(i) {
      if (!this.buffer || !this.loop) { U.toast('Record or open a loop first', 'bad'); return; }
      DJ.padFromBuffer(this.app, i, this.loop.name, this.buffer);
    }

    exportWav() {
      if (!this.buffer || !this.loop) { U.toast('Record or open a loop first', 'bad'); return; }
      U.download(DJ.bufferWav(this.buffer), (this.loop.name || 'loop').replace(/[^\w\- ]+/g, '') + '.wav');
      U.toast('Loop saved as WAV', 'ok');
    }

    /* ----------------------------------------------------------- metronome */

    startClick(first, spb) {
      this.stopClick();
      const eng = this.app.engine;
      const ctx = eng.ctx;
      const dest = eng.cueBus || eng.masterIn;
      let k = 0;
      const place = () => {
        while (first + k * spb < ctx.currentTime + 0.3) {
          const t = first + k * spb;
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.frequency.value = k % 4 === 0 ? 1500 : 1000;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.5, t + 0.002);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
          o.connect(g);
          g.connect(dest);
          o.start(t);
          o.stop(t + 0.07);
          k++;
        }
      };
      place();
      this.clickTimer = setInterval(place, 50);
    }

    stopClick() {
      if (this.clickTimer) { clearInterval(this.clickTimer); this.clickTimer = null; }
    }

    /* -------------------------------------------------------------- saving */

    fillList() {
      const names = Object.keys(this.saved).sort();
      this.list.innerHTML = '<option value="">saved loops…</option>' + names.map((n) => '<option>' + n.replace(/</g, '&lt;') + '</option>').join('');
    }

    save() {
      if (!this.loop) { U.toast('Record a loop first', 'bad'); return; }
      const name = (this.nameIn.value.trim() || this.loop.name).slice(0, 24);
      this.loop.name = name;
      this.saved[name] = clone(this.loop);
      U.store.set(KEY, this.saved);
      this.fillList();
      this.list.value = name;
      U.toast('Loop "' + name + '" saved', 'ok');
    }

    async openSaved(name) {
      if (!name || !this.saved[name]) return;
      this.stopPreview();
      const l = clone(this.saved[name]);
      if (!l.layers) l.layers = [{ patch: l.patch, ev: l.ev }]; // older single-layer saves
      this.loop = l;
      this.nameIn.value = name;
      await this.build();
    }

    del() {
      const name = this.list.value;
      if (!name || !this.saved[name]) return;
      delete this.saved[name];
      U.store.set(KEY, this.saved);
      this.fillList();
      U.toast('Loop "' + name + '" deleted');
    }

    stopAll() {
      if (this.state !== 'idle') this.finish();
      this.stopPreview();
    }
  }

  DJ.SynthLooper = SynthLooper;
})();
