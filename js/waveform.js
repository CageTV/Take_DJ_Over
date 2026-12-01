/* Canvas waveform views: full-track overview and a scrolling zoomed wave. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  const palCache = {};
  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function palette(accent) {
    if (palCache[accent]) return palCache[accent];
    const a = hexToRgb(accent);
    const out = [];
    for (let i = 0; i < 12; i++) {
      const t = i / 11;
      const r = Math.round(a[0] + (255 - a[0]) * t * 0.92);
      const g = Math.round(a[1] + (255 - a[1]) * t * 0.92);
      const b = Math.round(a[2] + (255 - a[2]) * t * 0.92);
      out.push('rgb(' + r + ',' + g + ',' + b + ')');
    }
    palCache[accent] = out;
    return out;
  }

  class WaveformView {
    constructor(canvas, mode) {
      this.cv = canvas;
      this.mode = mode;
      this.ctx = canvas.getContext('2d');
      this.deck = null;
      this.cache = null;
      this.cacheKey = '';
      this.viewStart = 0;
      this.viewSpan = 6;
      this.w = 300;
      this.h = 60;
      this.dpr = 1;
      this._init = false;
      this.resize();
    }

    attach(deck) {
      this.deck = deck;
      this.cacheKey = '';
      this._init = false;
    }

    resize() {
      const rect = this.cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(80, Math.round((rect.width || 300) * dpr));
      const h = Math.max(24, Math.round((rect.height || 60) * dpr));
      if (this.cv.width !== w || this.cv.height !== h) {
        this.cv.width = w;
        this.cv.height = h;
        this.cacheKey = '';
      }
      this.w = w;
      this.h = h;
      this.dpr = dpr;
    }

    timeAt(clientX) {
      const rect = this.cv.getBoundingClientRect();
      const x = U.clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      if (!this.deck) return 0;
      if (this.mode === 'overview') return x * this.deck.duration;
      return this.viewStart + x * this.viewSpan;
    }

    draw() {
      const g = this.ctx;
      const W = this.w;
      const H = this.h;
      g.clearRect(0, 0, W, H);
      const deck = this.deck;
      if (!deck || !deck.track || !deck.track.peaks) {
        this._empty();
        return;
      }
      if (this.mode === 'overview') this._overview();
      else this._zoom();
    }

    _empty() {
      const g = this.ctx;
      const W = this.w;
      const H = this.h;
      g.strokeStyle = '#131a24';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, Math.round(H / 2) + 0.5);
      g.lineTo(W, Math.round(H / 2) + 0.5);
      g.stroke();
      g.fillStyle = '#2a3444';
      g.font = '600 ' + Math.round(9 * this.dpr) + 'px ui-monospace, monospace';
      g.textAlign = 'center';
      g.fillText('NO SIGNAL', W / 2, H / 2 - 6 * this.dpr);
    }

    _buildCache() {
      const deck = this.deck;
      const p = deck.track.peaks;
      const key = deck.track.key + '|' + this.w + '|' + this.h;
      if (this.cache && this.cacheKey === key) return this.cache;
      const c = document.createElement('canvas');
      c.width = this.w;
      c.height = this.h;
      const g = c.getContext('2d');
      g.fillStyle = '#070a0f';
      g.fillRect(0, 0, this.w, this.h);
      const mid = this.h / 2;
      const colors = palette(deck.track.accent || '#23d5ee');
      for (let x = 0; x < this.w; x++) {
        const i = Math.min(p.count - 1, Math.floor((x / this.w) * p.count));
        const up = Math.max(0.012, p.max[i]);
        const dn = Math.max(0.012, -p.min[i]);
        const amp = Math.max(up, dn);
        const total = p.low[i] + p.mid[i] + p.high[i] + 0.0001;
        const bright = p.high[i] / total;
        const ci = Math.min(11, Math.max(0, Math.floor(bright * 11)));
        g.fillStyle = colors[ci];
        g.globalAlpha = 0.35 + Math.min(1, amp * 1.4) * 0.65;
        const y = mid - up * mid * 0.94;
        const hh = Math.max(1, (up + dn) * mid * 0.94);
        g.fillRect(x, y, 1, hh);
      }
      g.globalAlpha = 1;
      this.cache = c;
      this.cacheKey = key;
      return c;
    }

    _overview() {
      const g = this.ctx;
      const W = this.w;
      const H = this.h;
      const deck = this.deck;
      const cache = this._buildCache();
      const dur = Math.max(0.001, deck.duration);
      const pos = deck.position;
      const px = U.clamp(pos / dur, 0, 1) * W;

      g.globalAlpha = 0.42;
      g.drawImage(cache, 0, 0);
      g.globalAlpha = 1;
      g.save();
      g.beginPath();
      g.rect(0, 0, px, H);
      g.clip();
      g.drawImage(cache, 0, 0);
      g.restore();

      if (deck.loop.active && deck.loop.end > deck.loop.start) {
        const x0 = (deck.loop.start / dur) * W;
        const x1 = (deck.loop.end / dur) * W;
        g.fillStyle = 'rgba(245, 184, 67, 0.16)';
        g.fillRect(x0, 0, Math.max(1, x1 - x0), H);
        g.fillStyle = 'rgba(245, 184, 67, 0.9)';
        g.fillRect(x0, 0, 1, H);
        g.fillRect(x1 - 1, 0, 1, H);
      }

      for (let i = 0; i < 8; i++) {
        const t = deck.hotcues[i];
        if (t == null) continue;
        const x = (t / dur) * W;
        g.fillStyle = DJ.PAD_COLORS[i];
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + 4 * this.dpr, 0);
        g.lineTo(x, 5 * this.dpr);
        g.closePath();
        g.fill();
      }

      if (deck.cuePoint > 0) {
        const x = (deck.cuePoint / dur) * W;
        g.fillStyle = '#ffffff';
        g.fillRect(x - 1, 0, 2, H);
      }

      g.fillStyle = '#ffffff';
      g.fillRect(px - 1, 0, 2, H);
      g.fillStyle = 'rgba(255,255,255,0.16)';
      g.fillRect(px - 1, 0, 2, H);
    }

    _zoom() {
      const g = this.ctx;
      const W = this.w;
      const H = this.h;
      const deck = this.deck;
      const p = deck.track.peaks;
      const dur = Math.max(0.001, deck.duration);
      const span = this.viewSpan;
      const pos = deck.position;

      let target = pos - span * 0.62;
      target = U.clamp(target, 0, Math.max(0, dur - span));
      if (!this._init || Math.abs(target - this.viewStart) > span * 0.7) {
        this.viewStart = target;
        this._init = true;
      } else {
        this.viewStart += (target - this.viewStart) * 0.22;
      }
      const vs = this.viewStart;
      const mid = H / 2;
      const colors = palette(deck.track.accent || '#23d5ee');

      g.fillStyle = '#05080c';
      g.fillRect(0, 0, W, H);

      // beat grid
      if (deck.bpm) {
        const bl = 60 / deck.bpm;
        const first = deck.firstBeat;
        let b = Math.ceil((vs - first) / bl);
        for (; ; b++) {
          const t = first + b * bl;
          if (t > vs + span) break;
          if (t < vs) continue;
          const x = ((t - vs) / span) * W;
          const bar = ((b % 4) + 4) % 4 === 0;
          g.fillStyle = bar ? 'rgba(255,255,255,0.20)' : 'rgba(255,255,255,0.08)';
          g.fillRect(Math.round(x), 0, 1, H);
        }
      }

      for (let x = 0; x < W; x++) {
        const t = vs + (x / W) * span;
        const i = Math.min(p.count - 1, Math.max(0, Math.floor((t / dur) * p.count)));
        const up = Math.max(0.008, p.max[i]);
        const dn = Math.max(0.008, -p.min[i]);
        const total = p.low[i] + p.mid[i] + p.high[i] + 0.0001;
        const ci = Math.min(11, Math.max(0, Math.floor((p.high[i] / total) * 11)));
        g.fillStyle = colors[ci];
        g.globalAlpha = 0.55 + Math.min(1, Math.max(up, dn) * 1.5) * 0.45;
        const y = mid - up * mid * 0.95;
        const hh = Math.max(1, (up + dn) * mid * 0.95);
        g.fillRect(x, y, 1, hh);
      }
      g.globalAlpha = 1;

      // played region (subtle)
      const px = U.clamp(pos / dur, 0, 1);
      const playX = ((pos - vs) / span) * W;

      if (deck.loop.active && deck.loop.end > deck.loop.start) {
        const x0 = ((deck.loop.start - vs) / span) * W;
        const x1 = ((deck.loop.end - vs) / span) * W;
        if (x1 > 0 && x0 < W) {
          g.fillStyle = 'rgba(245, 184, 67, 0.14)';
          g.fillRect(x0, 0, Math.max(1, x1 - x0), H);
          g.fillStyle = 'rgba(245, 184, 67, 0.85)';
          g.fillRect(x0, 0, 1, H);
          g.fillRect(x1 - 1, 0, 1, H);
        }
      }

      for (let i = 0; i < 8; i++) {
        const t = deck.hotcues[i];
        if (t == null) continue;
        const x = ((t - vs) / span) * W;
        if (x < -8 || x > W + 8) continue;
        g.fillStyle = DJ.PAD_COLORS[i];
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + 5 * this.dpr, 0);
        g.lineTo(x, 6 * this.dpr);
        g.closePath();
        g.fill();
        g.fillRect(x - 0.5, 0, 1, H * 0.5);
      }

      if (deck.cuePoint > 0) {
        const x = ((deck.cuePoint - vs) / span) * W;
        if (x >= 0 && x <= W) {
          g.fillStyle = '#ffffff';
          g.fillRect(x - 1, 0, 2, H);
        }
      }

      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.fillRect(playX - 1, 0, 2, H);

      // centre line
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.fillRect(0, Math.round(mid), W, 1);
      void px;
    }
  }

  DJ.WaveformView = WaveformView;
})();
