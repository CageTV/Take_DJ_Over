/* Reusable controls: rotary knob, linear fader, LED level meter. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  function polar(cx, cy, r, deg) {
    const a = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }

  function arcPath(cx, cy, r, f0, f1) {
    const a0 = -135 + 270 * f0;
    const a1 = -135 + 270 * f1;
    if (Math.abs(a1 - a0) < 0.5) return '';
    const p0 = polar(cx, cy, r, a0);
    const p1 = polar(cx, cy, r, a1);
    const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
    return (
      'M ' + p0[0].toFixed(2) + ' ' + p0[1].toFixed(2) +
      ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' +
      p1[0].toFixed(2) + ' ' + p1[1].toFixed(2)
    );
  }

  class Knob {
    constructor(opts) {
      opts = opts || {};
      this.min = opts.min != null ? opts.min : 0;
      this.max = opts.max != null ? opts.max : 1;
      this.value = opts.value != null ? opts.value : this.min;
      this.default = opts.default != null ? opts.default : this.value;
      this.bipolar = !!opts.bipolar;
      this.onChange = opts.onChange || function () {};
      this.format = opts.format || null;
      this.size = opts.size || 46;
      this.dragging = false;

      const label = opts.label || '';
      const accent = opts.accent || '';
      this.el = U.h(
        '<div class="knob-wrap" tabindex="0" role="slider" aria-label="' + label + '"' +
          (opts.midi ? ' data-midi="' + opts.midi + '"' : '') +
          (accent ? ' style="--accent:' + accent + '"' : '') + '>' +
          '<div class="knob" style="--knob-size:' + this.size + 'px">' +
          '<svg class="knob-svg" viewBox="0 0 48 48">' +
          '<circle class="knob-bg" cx="24" cy="24" r="21"/>' +
          '<path class="knob-arc" d=""/>' +
          '<circle class="knob-cap" cx="24" cy="24" r="14.5"/>' +
          '<line class="knob-ptr" x1="24" y1="24" x2="24" y2="11"/>' +
          '</svg></div>' +
          '<div class="knob-label">' + label + '</div>' +
          '</div>'
      );
      this.arc = this.el.querySelector('.knob-arc');
      this.ptr = this.el.querySelector('.knob-ptr');
      this.labelEl = this.el.querySelector('.knob-label');
      this._bind();
      this.set(this.value, true);
    }

    _bind() {
      const knob = this.el.querySelector('.knob');
      let startY = 0;
      let startVal = 0;

      knob.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.dragging = true;
        startY = e.clientY;
        startVal = this.value;
        knob.setPointerCapture(e.pointerId);
      });
      knob.addEventListener('pointermove', (e) => {
        if (!this.dragging) return;
        const range = this.max - this.min;
        const fine = e.shiftKey ? 0.25 : 1;
        const dv = ((startY - e.clientY) / 140) * range * fine;
        this.set(startVal + dv);
      });
      const end = (e) => {
        if (!this.dragging) return;
        this.dragging = false;
        try {
          knob.releasePointerCapture(e.pointerId);
        } catch (err) {}
      };
      knob.addEventListener('pointerup', end);
      knob.addEventListener('pointercancel', end);
      knob.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.set(this.default);
      });
      knob.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          const step = (this.max - this.min) / (e.shiftKey ? 100 : 40);
          this.set(this.value + (e.deltaY < 0 ? step : -step));
        },
        { passive: false }
      );
      this.el.addEventListener('keydown', (e) => {
        const step = (this.max - this.min) / (e.shiftKey ? 100 : 50);
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
          this.set(this.value + step);
          e.preventDefault();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
          this.set(this.value - step);
          e.preventDefault();
        }
      });
    }

    set(v, silent) {
      this.value = U.clamp(v, this.min, this.max);
      const span = this.max - this.min || 1;
      const f = (this.value - this.min) / span;
      const start = this.bipolar ? 0.5 : 0;
      this.arc.setAttribute('d', arcPath(24, 24, 19, Math.min(start, f), Math.max(start, f)));
      const angle = -135 + 270 * f;
      const p = polar(24, 24, 12.5, angle);
      this.ptr.setAttribute('x2', p[0].toFixed(2));
      this.ptr.setAttribute('y2', p[1].toFixed(2));
      if (this.format) this.labelEl.textContent = this.format(this.value);
      if (!silent) this.onChange(this.value);
    }

    setValue(v) {
      this.set(v);
    }
  }

  class Fader {
    constructor(opts) {
      opts = opts || {};
      this.min = opts.min != null ? opts.min : 0;
      this.max = opts.max != null ? opts.max : 1;
      this.value = opts.value != null ? opts.value : this.min;
      this.default = opts.default != null ? opts.default : this.value;
      this.horizontal = !!opts.horizontal;
      // split: a crossfader. The left side of the line is deck A's colour, the
      // right side deck B's, and the side the cap favours glows brighter.
      this.split = !!opts.split && this.horizontal;
      this.snap = opts.snap || 0;
      this.onChange = opts.onChange || function () {};
      this.dragging = false;
      this.el = U.h(
        '<div class="fader-wrap"' + (opts.midi ? ' data-midi="' + opts.midi + '"' : '') + '>' +
          '<div class="fader' + (this.horizontal ? ' horizontal' : '') + (this.split ? ' xsplit' : '') + '">' +
          '<div class="track"></div><div class="fill"></div>' + (this.split ? '<div class="fill-b"></div>' : '') +
          '<div class="cap"></div>' +
          (this.snap && !this.horizontal ? '<div class="fader-center-mark"></div>' : '') +
          '</div></div>'
      );
      this.faderEl = this.el.querySelector('.fader');
      this.fill = this.el.querySelector('.fill');
      this.fillB = this.el.querySelector('.fill-b');
      this.cap = this.el.querySelector('.cap');
      this._bind();
      this.set(this.value, true);
    }

    _bind() {
      const el = this.faderEl;
      const apply = (e) => {
        const r = el.getBoundingClientRect();
        const span = this.max - this.min;
        let v;
        if (this.horizontal) {
          const f = U.clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
          v = this.min + f * span;
        } else {
          const f = U.clamp(1 - (e.clientY - r.top) / Math.max(1, r.height), 0, 1);
          v = this.min + f * span;
        }
        if (this.snap && Math.abs(v) < this.snap) v = 0;
        this.set(v);
      };
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.dragging = true;
        el.setPointerCapture(e.pointerId);
        apply(e);
      });
      el.addEventListener('pointermove', (e) => {
        if (this.dragging) apply(e);
      });
      const end = (e) => {
        if (!this.dragging) return;
        this.dragging = false;
        try {
          el.releasePointerCapture(e.pointerId);
        } catch (err) {}
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.set(this.default);
      });
      el.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const step = (this.max - this.min) / (e.shiftKey ? 100 : 50);
          this.set(this.value + (e.deltaY < 0 ? step : -step));
        },
        { passive: false }
      );
    }

    set(v, silent) {
      this.value = U.clamp(v, this.min, this.max);
      const span = this.max - this.min || 1;
      const f = (this.value - this.min) / span;
      if (this.horizontal) {
        this.cap.style.left = (f * 100).toFixed(2) + '%';
        if (this.split) {
          // Line from the left end to the cap in A's colour, cap to the right
          // end in B's. Moving either way both sides stay lit; the favoured
          // deck's side is the brighter one.
          const pct = (f * 100).toFixed(2);
          this.fill.style.left = '8px';
          this.fill.style.width = 'calc((100% - 16px) * ' + f.toFixed(4) + ')';
          this.fillB.style.left = 'calc(8px + (100% - 16px) * ' + f.toFixed(4) + ')';
          this.fillB.style.right = '8px';
          this.fillB.style.width = 'auto';
          this.fill.style.opacity = (0.35 + 0.65 * Math.min(1, (1 - f) * 2)).toFixed(3);
          this.fillB.style.opacity = (0.35 + 0.65 * Math.min(1, f * 2)).toFixed(3);
          this.faderEl.style.setProperty('--xf', pct);
        } else {
          this.fill.style.width = (f * 100).toFixed(2) + '%';
          this.fill.style.left = '0';
        }
      } else {
        this.cap.style.top = ((1 - f) * 100).toFixed(2) + '%';
        this.fill.style.height = (f * 100).toFixed(2) + '%';
      }
      if (!silent) this.onChange(this.value);
    }

    setValue(v) {
      this.set(v);
    }
  }

  class Meter {
    constructor(canvas, analysers, opts) {
      this.cv = canvas;
      this.g = canvas.getContext('2d');
      this.ans = analysers || [];
      // Vertical by default (the deck strips). Horizontal draws each channel as
      // its own band filling left to right, for a wide meter in the top bar.
      this.horizontal = !!(opts && opts.horizontal);
      this.bufs = this.ans.map((a) => new Float32Array(a.fftSize));
      this.levels = this.ans.map(() => 0);
      this.holds = this.ans.map(() => 0);
      this.level = 0;
      this.w = 0;
      this.h = 0;
      this.resize();
    }

    resize() {
      const rect = this.cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(6, Math.round((rect.width || 18) * dpr));
      const h = Math.max(20, Math.round((rect.height || 86) * dpr));
      if (this.cv.width !== w || this.cv.height !== h) {
        this.cv.width = w;
        this.cv.height = h;
      }
      this.w = w;
      this.h = h;
      this.dpr = dpr;
    }

    draw() {
      if (!this.g || !this.ans.length) return;
      if (this.cv.clientHeight && Math.abs(this.cv.getBoundingClientRect().height * (this.dpr || 1) - this.h) > 2) this.resize();
      const g = this.g;
      const W = this.w;
      const H = this.h;
      g.clearRect(0, 0, W, H);
      const n = this.ans.length;
      const colW = W / n;
      const rowH = H / n;
      let maxPeak = 0;

      for (let c = 0; c < n; c++) {
        const an = this.ans[c];
        const buf = this.bufs[c];
        an.getFloatTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = Math.abs(buf[i]);
          if (v > peak) peak = v;
        }
        const target = U.clamp(Math.pow(peak, 0.62), 0, 1);
        const cur = this.levels[c];
        this.levels[c] = target > cur ? target : cur * 0.86;
        if (this.levels[c] > this.holds[c]) this.holds[c] = this.levels[c];
        else this.holds[c] -= 0.004;
        if (peak > maxPeak) maxPeak = peak;

        const segs = this.horizontal ? 34 : 22;
        const gap = Math.max(1, Math.round(this.dpr));
        const segH = (H - segs * gap) / segs;
        const segW = (W - segs * gap) / segs;
        const lit = Math.round(this.levels[c] * segs);
        const holdSeg = Math.round(this.holds[c] * segs);

        for (let s = 0; s < segs; s++) {
          const frac = s / segs;
          let color = '#1b2430';
          if (s < lit) {
            color = frac > 0.9 ? '#f4553f' : frac > 0.72 ? '#f5b843' : '#35d39b';
          } else if (s === holdSeg - 1) {
            color = frac > 0.9 ? '#7a2c25' : frac > 0.72 ? '#7a5f27' : '#1f6f56';
          }
          g.fillStyle = color;
          if (this.horizontal) {
            g.fillRect(s * (segW + gap), c * rowH + gap * 0.5, Math.max(1, segW), Math.max(1, rowH - gap));
          } else {
            const y = H - (s + 1) * (segH + gap);
            g.fillRect(c * colW + gap * 0.5, y, Math.max(1, colW - gap), Math.max(1, segH));
          }
        }
      }
      this.level = maxPeak;
    }
  }

  DJ.Knob = Knob;
  DJ.Fader = Fader;
  DJ.Meter = Meter;
})();
