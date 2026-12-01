/* Video mixing: the picture follows each audio deck, plus transitions, effects,
   beat-synced clip pads, a projector window and video recording.
   Decoding is the browser's own <video>; compositing is one WebGL pass. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  const OUT_W = 1280;
  const OUT_H = 720;
  const PAD_COUNT = 4;

  const TRANSITIONS = ['CUT', 'FADE', 'SLIDE', 'ZOOM', 'WHIP', 'GLITCH', 'BLUR', 'PIXEL'];
  const EFFECTS = [
    'NONE',
    'NEGATIVE',
    'STROBE',
    'BOOM',
    'COLORIZE',
    'PIXELATE',
    'MIRROR',
    'KALEIDO',
    'RGB SPLIT',
    'POSTERIZE',
    'SCANLINES',
  ];

  const VERT = [
    'attribute vec2 aPos;',
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = aPos * 0.5 + 0.5;',
    '  gl_Position = vec4(aPos, 0.0, 1.0);',
    '}',
  ].join('\n');

  const FRAG = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uA;',
    'uniform sampler2D uB;',
    'uniform sampler2D uP;',
    'uniform sampler2D uIdle;',
    'uniform float uAspectA;',
    'uniform float uAspectB;',
    'uniform float uAspectP;',
    'uniform float uOutAspect;',
    'uniform float uHasA;',
    'uniform float uHasB;',
    'uniform float uHasP;',
    'uniform float uMix;',
    'uniform float uAmp;',
    'uniform float uBeat;',
    'uniform float uTime;',
    'uniform int uTransition;',
    'uniform int uEffect;',
    '',
    'vec2 fit(vec2 uv, float src) {',
    '  if (src > uOutAspect) { float s = uOutAspect / src; uv.x = (uv.x - 0.5) * s + 0.5; }',
    '  else { float s = src / uOutAspect; uv.y = (uv.y - 0.5) * s + 0.5; }',
    '  return uv;',
    '}',
    'vec3 texA(vec2 uv) { return texture2D(uA, clamp(fit(uv, uAspectA), 0.001, 0.999)).rgb; }',
    'vec3 texB(vec2 uv) { return texture2D(uB, clamp(fit(uv, uAspectB), 0.001, 0.999)).rgb; }',
    'vec3 texP(vec2 uv) { return texture2D(uP, clamp(fit(uv, uAspectP), 0.001, 0.999)).rgb; }',
    'float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
    '',
    'vec3 mixed(vec2 uv, float t) {',
    '  if (uTransition == 0) return t < 0.5 ? texA(uv) : texB(uv);',
    '  if (uTransition == 2) {',
    '    vec3 a = texA(uv + vec2(t, 0.0));',
    '    vec3 b = texB(uv - vec2(1.0 - t, 0.0));',
    '    return uv.x > 1.0 - t ? b : a;',
    '  }',
    '  if (uTransition == 3) {',
    '    vec2 ua = (uv - 0.5) / mix(1.0, 0.55, t) + 0.5;',
    '    vec2 ub = (uv - 0.5) / mix(1.6, 1.0, t) + 0.5;',
    '    return mix(texA(ua), texB(ub), smoothstep(0.05, 0.95, t));',
    '  }',
    '  if (uTransition == 4) {',
    '    float w = sin(t * 3.14159) * 0.2;',
    '    vec3 a = vec3(0.0);',
    '    vec3 b = vec3(0.0);',
    '    for (int i = 0; i < 6; i++) {',
    '      float o = (float(i) / 5.0 - 0.5) * w;',
    '      a += texA(uv + vec2(o, 0.0));',
    '      b += texB(uv + vec2(o, 0.0));',
    '    }',
    '    return mix(a / 6.0, b / 6.0, smoothstep(0.2, 0.8, t));',
    '  }',
    '  if (uTransition == 5) {',
    '    float g = sin(t * 3.14159) * 0.09;',
    '    float band = floor(uv.y * 24.0);',
    '    float off = (hash(vec2(band, floor(uTime * 18.0))) - 0.5) * g;',
    '    vec2 q = uv + vec2(off, 0.0);',
    '    vec3 a = texA(q);',
    '    vec3 b = texB(q);',
    '    vec3 c = mix(a, b, smoothstep(0.3, 0.7, t));',
    '    float r = mix(texA(q + vec2(g * 0.6, 0.0)).r, texB(q + vec2(g * 0.6, 0.0)).r, t);',
    '    float bl = mix(texA(q - vec2(g * 0.6, 0.0)).b, texB(q - vec2(g * 0.6, 0.0)).b, t);',
    '    return vec3(r, c.g, bl);',
    '  }',
    '  if (uTransition == 6) {',
    '    float r = sin(t * 3.14159) * 0.014;',
    '    vec3 a = vec3(0.0);',
    '    vec3 b = vec3(0.0);',
    '    for (int i = 0; i < 9; i++) {',
    '      float ang = float(i) * 0.6981;',
    '      vec2 o = vec2(cos(ang), sin(ang)) * r;',
    '      a += texA(uv + o);',
    '      b += texB(uv + o);',
    '    }',
    '    return mix(a / 9.0, b / 9.0, smoothstep(0.1, 0.9, t));',
    '  }',
    '  if (uTransition == 7) {',
    '    float px = mix(140.0, 9.0, 1.0 - abs(t - 0.5) * 2.0);',
    '    vec2 q = (floor(uv * px) + 0.5) / px;',
    '    return mix(texA(q), texB(q), smoothstep(0.15, 0.85, t));',
    '  }',
    '  return mix(texA(uv), texB(uv), t);',
    '}',
    '',
    'vec3 hueShift(vec3 c, float a) {',
    '  const vec3 k = vec3(0.57735);',
    '  float ca = cos(a);',
    '  return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);',
    '}',
    '',
    'void main() {',
    '  vec2 uv = vUv;',
    '  float any = max(uHasA, uHasB);',
    '  vec3 col;',
    '  if (any < 0.5) {',
    '    float d = length(uv - vec2(0.5));',
    '    col = mix(vec3(0.03, 0.07, 0.11), vec3(0.004, 0.008, 0.016), smoothstep(0.05, 0.78, d));',
    '    float ring = smoothstep(0.03, 0.0, abs(d - (0.24 + 0.03 * uBeat))) * (0.3 + 0.7 * uBeat);',
    '    col += vec3(0.13, 0.83, 0.93) * ring * 0.35;',
    '    vec2 luv = vec2((uv.x - 0.5) / 0.6 + 0.5, (uv.y - 0.55) / 0.2 + 0.5);',
    '    if (luv.x > 0.0 && luv.x < 1.0 && luv.y > 0.0 && luv.y < 1.0) {',
    '      col += texture2D(uIdle, luv).rgb * (0.75 + 0.25 * uBeat);',
    '    }',
    '  } else if (uHasA < 0.5) {',
    '    col = texB(uv);',
    '  } else if (uHasB < 0.5) {',
    '    col = texA(uv);',
    '  } else {',
    '    col = mixed(uv, clamp(uMix, 0.0, 1.0));',
    '  }',
    '',
    '  float amp = clamp(uAmp, 0.0, 1.0);',
    '  if (uEffect == 1) {',
    '    col = mix(col, 1.0 - col, amp);',
    '  } else if (uEffect == 2) {',
    '    float gate = fract(uTime * 8.0) < 0.55 ? 1.0 : 0.12;',
    '    col *= mix(1.0, gate, amp);',
    '  } else if (uEffect == 3) {',
    '    vec2 c = (uv - 0.5) / (1.0 + 0.14 * uBeat * amp) + 0.5;',
    '    vec3 base = any < 0.5 ? col : (uHasB < 0.5 ? texA(c) : (uHasA < 0.5 ? texB(c) : mixed(c, uMix)));',
    '    col = base * (1.0 + 0.16 * uBeat * amp);',
    '  } else if (uEffect == 4) {',
    '    col = hueShift(col, amp * (uTime * 0.7 + uBeat * 1.2));',
    '  } else if (uEffect == 5) {',
    '    float px = mix(40.0, 3.0, amp);',
    '    vec2 q = (floor(uv * px) + 0.5) / px;',
    '    vec3 base = any < 0.5 ? col : (uHasB < 0.5 ? texA(q) : (uHasA < 0.5 ? texB(q) : mixed(q, uMix)));',
    '    col = mix(col, base, amp);',
    '  } else if (uEffect == 6) {',
    '    vec2 q = vec2(mix(uv.x, 1.0 - abs(uv.x * 2.0 - 1.0), amp), uv.y);',
    '    vec3 base = any < 0.5 ? col : (uHasB < 0.5 ? texA(q) : (uHasA < 0.5 ? texB(q) : mixed(q, uMix)));',
    '    col = base;',
    '  } else if (uEffect == 7) {',
    '    vec2 p = uv - 0.5;',
    '    float r = length(p);',
    '    float a = atan(p.y, p.x);',
    '    float seg = 3.14159 / mix(2.0, 6.0, amp);',
    '    a = abs(mod(a, seg * 2.0) - seg);',
    '    vec2 q = vec2(cos(a), sin(a)) * r + 0.5;',
    '    vec3 base = any < 0.5 ? col : (uHasB < 0.5 ? texA(q) : (uHasA < 0.5 ? texB(q) : mixed(q, uMix)));',
    '    col = mix(col, base, amp);',
    '  } else if (uEffect == 8) {',
    '    float dx = 0.012 * amp * (0.6 + 0.8 * uBeat);',
    '    vec2 qa = vec2(uv.x + dx, uv.y);',
    '    vec2 qb = vec2(uv.x - dx, uv.y);',
    '    vec3 a1 = any < 0.5 ? col : (uHasB < 0.5 ? texA(qa) : (uHasA < 0.5 ? texB(qa) : mixed(qa, uMix)));',
    '    vec3 b1 = any < 0.5 ? col : (uHasB < 0.5 ? texA(qb) : (uHasA < 0.5 ? texB(qb) : mixed(qb, uMix)));',
    '    col = vec3(a1.r, col.g, b1.b);',
    '  } else if (uEffect == 9) {',
    '    float lv = mix(24.0, 4.0, amp);',
    '    col = mix(col, floor(col * lv + 0.5) / lv, amp);',
    '  } else if (uEffect == 10) {',
    '    float s = 0.86 + 0.14 * sin(vUv.y * 720.0 * 1.6);',
    '    col *= mix(1.0, s, amp);',
    '  }',
    '',
    '  if (uHasP > 0.5) col = texP(uv);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error('shader: ' + gl.getShaderInfoLog(sh));
    }
    return sh;
  }

  class VideoEngine {
    constructor(app) {
      this.app = app;
      this.el = null;
      this.canvas = null;
      this.gl = null;
      this.popup = null;
      this.popupCtx = null;
      this.rafId = 0;
      this.lastDrawAt = 0;
      this.ticker = 0;
      this.sources = { A: null, B: null };
      this.pads = new Array(PAD_COUNT).fill(null);
      this.activePad = -1;
      this.linkAudio = true;
      this.videoMix = 0.5;
      this.transition = 1;
      this.effect = 0;
      this.amount = 0.7;
      this.beat = 0;
      this._beatIdx = -1;
      this._lastTick = 0;
      this.recorder = null;
      this.recAudio = null;
      this.chunks = [];
    }

    /* ------------------------------------------------------------- build */

    mount(el) {
      this.el = el;
      el.className = 'vid';
      el.innerHTML =
        '<div class="vid-stage" data-ref="stage"><canvas data-ref="cv" width="' + OUT_W + '" height="' + OUT_H + '"></canvas>' +
        '<div class="vid-badge" data-ref="badge">NO VIDEO</div></div>' +
        '<div class="vid-row">' +
        '<span class="vid-lbl">FADE</span>' +
        '<select data-ref="transition" title="Transition between deck A and deck B">' +
        TRANSITIONS.map((t, i) => '<option value="' + i + '">' + t + '</option>').join('') +
        '</select>' +
        '<button class="chip tiny" data-act="auto" title="Fade the video across to the other deck">AUTO</button>' +
        '<button class="chip tiny on" data-act="link" title="Video follows the audio crossfader">LINK</button>' +
        '</div>' +
        '<div class="vid-row">' +
        '<span class="vid-lbl">FX</span>' +
        '<select data-ref="effect" title="Video effect">' +
        EFFECTS.map((t, i) => '<option value="' + i + '">' + t + '</option>').join('') +
        '</select>' +
        '<input class="vid-range" data-ref="amount" type="range" min="0" max="1" step="0.01" value="0.7" title="Effect amount">' +
        '</div>' +
        '<div class="vid-row vid-row-out">' +
        '<button class="chip tiny" data-act="window" title="Pop the output into its own window, any screen; it reopens where you left it and can be resized">WINDOW</button>' +
        '<button class="chip tiny" data-act="full" title="Fullscreen the video output">FULL</button>' +
        '<button class="chip tiny" data-act="rec" title="Record the video mix with the master audio">REC</button>' +
        '<span class="vid-time" data-ref="rectime"></span>' +
        '</div>' +
        '<div class="vid-pads" data-ref="pads"></div>' +
        '<p class="vid-hint">Drop a video on a deck — mp4, mov, mkv, avi, wmv, flv, webm. Anything Chrome cannot open is converted on the way in. Or drag one onto a pad to splice it in. The picture follows the deck\'s speed, loops, cues and scratching.</p>';

      this.canvas = el.querySelector('[data-ref="cv"]');
      this.stage = el.querySelector('[data-ref="stage"]');
      this.badge = el.querySelector('[data-ref="badge"]');
      this.rectime = el.querySelector('[data-ref="rectime"]');

      const sel = el.querySelector('[data-ref="transition"]');
      sel.value = String(this.transition);
      sel.addEventListener('change', () => {
        this.transition = Number(sel.value);
      });
      const fx = el.querySelector('[data-ref="effect"]');
      fx.value = '0';
      fx.addEventListener('change', () => {
        this.effect = Number(fx.value);
        fx.classList.toggle('on', this.effect !== 0);
      });
      const amount = el.querySelector('[data-ref="amount"]');
      amount.addEventListener('input', () => {
        this.amount = Number(amount.value);
      });
      el.querySelector('[data-act="auto"]').addEventListener('click', () => this.autoTransition());
      el.querySelector('[data-act="link"]').addEventListener('click', (e) => {
        this.linkAudio = !this.linkAudio;
        e.currentTarget.classList.toggle('on', this.linkAudio);
        U.toast(this.linkAudio ? 'Video follows the audio crossfader' : 'Video has its own crossfader');
      });
      el.querySelector('[data-act="window"]').addEventListener('click', () => this.toggleWindow());
      el.querySelector('[data-act="full"]').addEventListener('click', () => this.toggleFullscreen());
      el.querySelector('[data-act="rec"]').addEventListener('click', () => this.toggleRecord());

      const pads = el.querySelector('[data-ref="pads"]');
      for (let i = 0; i < PAD_COUNT; i++) {
        const b = U.h(
          '<button class="vpad" data-pad="' + i + '"><span class="idx">V' + (i + 1) + '</span><span class="name">empty</span></button>'
        );
        b.addEventListener('click', (e) => {
          if (e.shiftKey) this.clearPad(i);
          else this.togglePad(i);
        });
        b.addEventListener('dragover', (e) => {
          e.preventDefault();
          e.stopPropagation();
          b.classList.add('dragover');
        });
        b.addEventListener('dragleave', () => b.classList.remove('dragover'));
        b.addEventListener('drop', (e) => {
          e.preventDefault();
          e.stopPropagation();
          b.classList.remove('dragover');
          const overlay = document.getElementById('drop-overlay');
          if (overlay) overlay.classList.remove('show');
          const dt = e.dataTransfer;
          const trackId = Number((dt && dt.getData && dt.getData('application/x-tdj-track')) || 0);
          if (trackId) {
            const track = this.app.library.tracks.find((t) => t.id === trackId);
            if (!track) return;
            if (!track.video || !track.videoUrl) {
              U.toast('That track has no video — drop a video file on the pad', 'bad');
              return;
            }
            this.loadPadUrl(i, track.videoUrl, track.name);
            U.toast('Video pad V' + (i + 1) + ' ← ' + track.name, 'ok');
            return;
          }
          const file = dt && dt.files && dt.files[0];
          if (!file) return;
          if (!U.isVideoFile(file)) {
            U.toast('Video pads take video files (mp4, webm, mov)', 'bad');
            return;
          }
          this.loadPad(i, file);
        });
        pads.appendChild(b);
      }

      this.startGL();
      this.paint();
      this.loop();
    }

    startGL() {
      const gl = this.canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        preserveDrawingBuffer: true,
      });
      if (!gl) {
        this.badge.textContent = 'NO WEBGL';
        if (U.report) U.report('video: WebGL context unavailable');
        return;
      }
      this.gl = gl;
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        if (U.report) U.report('video: shader link failed: ' + gl.getProgramInfoLog(prog));
        return;
      }
      this.prog = prog;
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      this.tex = { A: this.makeTexture(), B: this.makeTexture(), P: this.makeTexture(), idle: this.makeTexture() };
      this.u = {};
      [
        'uA', 'uB', 'uP', 'uIdle', 'uAspectA', 'uAspectB', 'uAspectP', 'uOutAspect',
        'uHasA', 'uHasB', 'uHasP', 'uMix', 'uAmp', 'uBeat', 'uTime',
        'uTransition', 'uEffect',
      ].forEach((name) => {
        this.u[name] = gl.getUniformLocation(prog, name);
      });
      gl.uniform1i(this.u.uA, 0);
      gl.uniform1i(this.u.uB, 1);
      gl.uniform1i(this.u.uP, 2);
      gl.uniform1i(this.u.uIdle, 3);
      gl.uniform1f(this.u.uOutAspect, OUT_W / OUT_H);

      const logo = new Image();
      logo.onload = () => {
        gl.bindTexture(gl.TEXTURE_2D, this.tex.idle);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, logo);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      };
      logo.src = 'media/logo-wide.png';
    }

    makeTexture() {
      const gl = this.gl;
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      return t;
    }

    /* ----------------------------------------------------------- sources */

    newVideo() {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      return v;
    }

    attach(deckId, track) {
      const slot = this.sources[deckId];
      if (!track || !track.videoUrl) {
        if (slot) {
          try {
            slot.el.pause();
            slot.el.removeAttribute('src');
            slot.el.load();
          } catch (err) {}
          this.sources[deckId] = null;
        }
        this.paint();
        return;
      }
      if (slot && slot.url === track.videoUrl) return;
      const el = this.newVideo();
      el.src = track.videoUrl;
      el.play().catch(() => {});
      el.pause();
      this.sources[deckId] = { el, url: track.videoUrl, name: track.name, ready: false };
      el.addEventListener('loadedmetadata', () => {
        const s = this.sources[deckId];
        if (s && s.el === el) {
          s.ready = true;
          s.aspect = el.videoWidth && el.videoHeight ? el.videoWidth / el.videoHeight : 16 / 9;
          this.paint();
        }
      });
      el.addEventListener('error', () => {
        U.toast('This browser cannot play ' + track.name + ' — try mp4 (h264) or webm', 'bad');
      });
      this.paint();
    }

    padSource(i) {
      const p = this.pads[i];
      return p && p.el && p.ready ? p : null;
    }

    async loadPad(i, file) {
      const name = file.name.replace(/\.[^.]+$/, '');
      let url = URL.createObjectURL(file);
      if (!(await U.probeVideo(url)).ok) {
        U.toast('Converting ' + name + ' for the pad — this can take a minute', 'ok');
        try {
          const made = await U.convertVideo(file);
          if (!(await U.probeVideo(made.url)).ok) throw new Error('Chrome still will not play the converted file');
          url = made.url;
        } catch (err) {
          U.toast('Could not open ' + file.name + ': ' + err.message, 'bad');
          return;
        }
      }
      this.loadPadUrl(i, url, name);
      U.toast('Video pad V' + (i + 1) + ' ← ' + name, 'ok');
    }

    loadPadUrl(i, url, name) {
      const el = this.newVideo();
      el.src = url;
      el.loop = true;
      const pad = { el, name, url, ready: false, aspect: 16 / 9 };
      this.pads[i] = pad;
      el.addEventListener('loadedmetadata', () => {
        pad.ready = true;
        pad.aspect = el.videoWidth && el.videoHeight ? el.videoWidth / el.videoHeight : 16 / 9;
        this.paint();
      });
      this.paint();
    }

    firePad(i) {
      const pad = this.pads[i];
      if (!pad || !pad.el.src) {
        U.toast('Video pad V' + (i + 1) + ' is empty — drop a clip on it', 'bad');
        return;
      }
      for (let n = 0; n < PAD_COUNT; n++) if (n !== i) this.stopPad(n);
      const el = pad.el;
      const ctx = this.app.engine.ctx;
      el.currentTime = 0;
      const start = () => el.play().catch(() => {});
      if (this.app.quantize !== false && ctx) {
        const deck = this.app.decks[this.app.activeDeck];
        if (deck && deck.loaded && deck.playing && deck.bpm) {
          const beat = 60 / (deck.effectiveBpm || deck.bpm);
          const wait = ((Math.ceil(deck.position / beat) * beat - deck.position) / (deck.rate || 1)) * 1000;
          setTimeout(start, U.clamp(wait, 0, beat * 1000));
        } else {
          start();
        }
      } else {
        start();
      }
      this.activePad = i;
      this.paint();
    }

    stopPad(i) {
      const pad = this.pads[i];
      if (!pad) return;
      try {
        pad.el.pause();
      } catch (err) {}
      if (this.activePad === i) this.activePad = -1;
      this.paint();
    }

    clearPad(i) {
      const pad = this.pads[i];
      if (!pad) return;
      this.stopPad(i);
      try {
        pad.el.removeAttribute('src');
        pad.el.load();
      } catch (err) {}
      this.pads[i] = null;
      this.paint();
    }

    togglePad(i) {
      if (this.activePad === i) this.stopPad(i);
      else this.firePad(i);
    }

    /* ------------------------------------------------------------ mixing */

    autoTransition() {
      const from = this.linkAudio ? this.app.crossfaderValue : this.videoMix;
      const to = from < 0.5 ? 1 : 0;
      const t0 = performance.now();
      const step = () => {
        const k = U.clamp((performance.now() - t0) / 1400, 0, 1);
        const eased = k * k * (3 - 2 * k);
        const v = from + (to - from) * eased;
        if (this.linkAudio) {
          this.app.setCrossfader(v);
          if (this.app.xfader) this.app.xfader.set(v, true);
        } else {
          this.videoMix = v;
        }
        if (k < 1) requestAnimationFrame(step);
      };
      step();
    }

    mixValue() {
      return this.linkAudio ? this.app.crossfaderValue : this.videoMix;
    }

    beatLevel(now) {
      const deck = this.app.decks[this.app.activeDeck] || this.app.decks.A;
      let src = deck;
      if (!src || !src.loaded || !src.bpm) {
        const other = this.app.decks[this.app.activeDeck === 'A' ? 'B' : 'A'];
        src = other && other.loaded && other.bpm ? other : null;
      }
      if (src && src.playing && src.bpm) {
        const beat = 60 / (src.effectiveBpm || src.bpm);
        const idx = Math.floor(src.position / beat);
        if (idx !== this._beatIdx) {
          this._beatIdx = idx;
          this.beat = 1;
        }
      }
      const dt = now - (this._lastTick || now);
      this._lastTick = now;
      this.beat = Math.max(0, this.beat - dt / 420);
      return this.beat;
    }

    syncDeck(id) {
      const slot = this.sources[id];
      if (!slot) return;
      const deck = this.app.decks[id];
      const el = slot.el;
      if (!deck || !deck.loaded || !deck.track || !deck.track.videoUrl) return;
      if (deck.scratching) {
        if (!el.paused) el.pause();
        const t = U.clamp(deck.position, 0, Math.max(0, (el.duration || deck.duration || 0) - 0.05));
        if (Math.abs(el.currentTime - t) > 0.03) el.currentTime = t;
        return;
      }
      if (deck.playing) {
        const rate = U.clamp(deck.rate || 1, 0.25, 4);
        if (Math.abs((el.playbackRate || 1) - rate) > 0.01) el.playbackRate = rate;
        if (el.paused) {
          el.currentTime = U.clamp(deck.position, 0, Math.max(0, (el.duration || 0) - 0.05));
          el.play().catch(() => {});
        }
        const drift = el.currentTime - deck.position;
        if (Math.abs(drift) > 0.14 || drift < -0.3) {
          el.currentTime = U.clamp(deck.position, 0, Math.max(0, (el.duration || 0) - 0.05));
        }
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - deck.position) > 0.06) {
          el.currentTime = U.clamp(deck.position, 0, Math.max(0, (el.duration || 0) - 0.05));
        }
      }
    }

    /* ------------------------------------------------------------ render */

    loop() {
      cancelAnimationFrame(this.rafId);
      const tick = () => {
        this.rafId = requestAnimationFrame(tick);
        this.draw();
      };
      this.rafId = requestAnimationFrame(tick);
      // rAF stops in a window that lost focus (the projector window takes it), and
      // timers keep running while audio plays, so this keeps the output alive.
      clearInterval(this.ticker);
      this.ticker = setInterval(() => {
        if (performance.now() - this.lastDrawAt > 60) this.draw();
      }, 33);
    }

    draw() {
      if (!this.gl || !this.prog) return;
      const gl = this.gl;
      const now = performance.now();
      this.lastDrawAt = now;
      this.syncDeck('A');
      this.syncDeck('B');
      this.beatLevel(now);

      const a = this.sources.A;
      const b = this.sources.B;
      const pad = this.activePad >= 0 ? this.padSource(this.activePad) : null;

      this.upload(0, this.tex.A, a && a.ready ? a.el : null);
      this.upload(1, this.tex.B, b && b.ready ? b.el : null);
      this.upload(2, this.tex.P, pad ? pad.el : null);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.tex.idle);

      gl.uniform1f(this.u.uHasA, a && a.ready ? 1 : 0);
      gl.uniform1f(this.u.uHasB, b && b.ready ? 1 : 0);
      gl.uniform1f(this.u.uHasP, pad ? 1 : 0);
      gl.uniform1f(this.u.uAspectA, a && a.aspect ? a.aspect : 16 / 9);
      gl.uniform1f(this.u.uAspectB, b && b.aspect ? b.aspect : 16 / 9);
      gl.uniform1f(this.u.uAspectP, pad && pad.aspect ? pad.aspect : 16 / 9);
      gl.uniform1f(this.u.uMix, this.mixValue());
      gl.uniform1f(this.u.uAmp, this.amount);
      gl.uniform1f(this.u.uBeat, this.beat);
      gl.uniform1f(this.u.uTime, now / 1000);
      gl.uniform1i(this.u.uTransition, this.transition);
      gl.uniform1i(this.u.uEffect, this.effect);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (this.popupCtx && !this.popupClosed()) {
        try {
          this.popupCtx.drawImage(this.canvas, 0, 0, this.popupCtx.canvas.width, this.popupCtx.canvas.height);
        } catch (err) {}
      }
      if (this.rectime && this.recorder) {
        this.rectime.textContent = U.fmtShort((now - this.recStarted) / 1000);
      }
    }

    upload(slot, tex, video) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (!video || video.readyState < 2) return;
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      } catch (err) {}
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    }

    paint() {
      if (!this.el) return;
      const a = this.sources.A;
      const b = this.sources.B;
      const names = [];
      if (a && a.ready) names.push('A');
      if (b && b.ready) names.push('B');
      if (this.badge) this.badge.textContent = names.length ? 'LIVE ' + names.join('+') : 'NO VIDEO';
      this.badge.classList.toggle('live', names.length > 0);
      Array.from(this.el.querySelectorAll('.vpad')).forEach((btn, i) => {
        const pad = this.pads[i];
        const playing = this.activePad === i;
        btn.classList.toggle('filled', !!(pad && pad.ready));
        btn.classList.toggle('playing', playing);
        btn.querySelector('.name').textContent = pad ? pad.name : 'empty';
      });
    }

    /* ------------------------------------------------------------- output */

    popupClosed() {
      return !this.popup || this.popup.closed;
    }

    // Where the video window was last time: which screen, and how big. Chrome
    // clamps it to an existing display if that screen is gone.
    windowPrefs() {
      const saved = U.store.get('videoWindow', null) || {};
      const size = (v, fallback) => (Number.isFinite(v) && v > 200 ? Math.round(v) : fallback);
      return {
        width: size(saved.width, 1280),
        height: size(saved.height, 720),
        left: Number.isFinite(saved.left) ? Math.round(saved.left) : 90,
        top: Number.isFinite(saved.top) ? Math.round(saved.top) : 60,
      };
    }

    saveWindow(w) {
      try {
        if (!w || w.closed) return;
        U.store.set('videoWindow', {
          left: w.screenX,
          top: w.screenY,
          width: w.outerWidth,
          height: w.outerHeight,
        });
      } catch (err) {}
    }

    toggleWindow() {
      if (this.popup && !this.popup.closed) {
        this.closeWindow();
        return;
      }
      const p = this.windowPrefs();
      const w = window.open(
        '',
        'tdj-video',
        'popup=yes,resizable=yes,scrollbars=no,menubar=no,toolbar=no,location=no,status=no,' +
          'width=' + p.width + ',height=' + p.height + ',left=' + p.left + ',top=' + p.top
      );
      if (!w) {
        U.toast('The browser blocked the video window — allow popups for 127.0.0.1', 'bad');
        return;
      }
      w.document.write(
        '<!doctype html><html><head><title>Take DJ Over — video out</title><style>' +
          'html,body{margin:0;height:100%;background:#000;overflow:hidden}' +
          'canvas{width:100vw;height:100vh;object-fit:contain;display:block}' +
          '</style></head><body><canvas width="' + OUT_W + '" height="' + OUT_H + '"></canvas></body></html>'
      );
      w.document.close();
      const cv = w.document.querySelector('canvas');
      this.popup = w;
      this.popupCtx = cv.getContext('2d');
      const remember = () => this.saveWindow(w);
      ['resize', 'move', 'beforeunload'].forEach((ev) => w.addEventListener(ev, remember));
      U.toast('Video window open — put it on the screen and size it; it reopens like that', 'ok');
    }

    closeWindow() {
      if (this.popup && !this.popup.closed) {
        this.saveWindow(this.popup);
        try {
          this.popup.close();
        } catch (err) {}
      }
      this.popup = null;
      this.popupCtx = null;
    }

    toggleFullscreen() {
      const target = this.stage;
      if (!target) return;
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
        return;
      }
      target.requestFullscreen().catch(() => U.toast('Fullscreen was refused', 'bad'));
    }

    /* ----------------------------------------------------------- recording */

    async toggleRecord() {
      const btn = this.el && this.el.querySelector('[data-act="rec"]');
      if (this.recorder) {
        try {
          this.recorder.stop();
        } catch (err) {}
        return;
      }
      if (!this.canvas.captureStream || typeof MediaRecorder === 'undefined') {
        U.toast('This browser cannot record the video output', 'bad');
        return;
      }
      const stream = this.canvas.captureStream(30);
      const engine = this.app.engine;
      try {
        if (engine.ctx && engine.limiter) {
          const dest = engine.ctx.createMediaStreamDestination();
          engine.limiter.connect(dest);
          dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
          this.recAudio = dest;
        }
      } catch (err) {}
      const types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      let rec;
      try {
        rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 6000000 } : undefined);
      } catch (err) {
        U.toast('Recording failed to start: ' + err.message, 'bad');
        return;
      }
      this.chunks = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size) this.chunks.push(e.data);
      };
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
        this.chunks = [];
        this.recorder = null;
        if (this.recAudio) {
          try {
            this.recAudio.disconnect();
          } catch (err) {}
          this.recAudio = null;
        }
        if (btn) {
          btn.classList.remove('live');
          btn.textContent = 'REC';
        }
        if (this.rectime) this.rectime.textContent = '';
        if (blob.size < 1000) {
          U.toast('Nothing was recorded', 'bad');
          return;
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        U.download(blob, 'take-dj-over-video-' + stamp + '.webm');
        U.toast('Saved ' + (blob.size / 1048576).toFixed(1) + ' MB video', 'ok');
      };
      this.recorder = rec;
      this.recStarted = performance.now();
      rec.start(1000);
      if (btn) {
        btn.classList.add('live');
        btn.textContent = 'STOP';
      }
      U.toast('Recording the video mix with master audio', 'ok');
    }
  }

  DJ.VideoEngine = VideoEngine;
})();
