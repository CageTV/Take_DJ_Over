/* Small shared helpers. Loaded first as a classic script; everything hangs off window.DJ. */
(function () {
  'use strict';
  const DJ = (window.DJ = window.DJ || {});
  const U = (DJ.util = {});

  U.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  U.lerp = (a, b, t) => a + (b - a) * t;
  U.frac = (x) => x - Math.floor(x);
  U.dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));
  U.gainToDb = (g) => (g <= 0.000001 ? -60 : 20 * Math.log10(g));
  U.sign = (v) => (v < 0 ? -1 : v > 0 ? 1 : 0);

  U.fmtClock = (s) => {
    if (!isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    const t = Math.floor((s % 1) * 10);
    return m + ':' + String(sec).padStart(2, '0') + '.' + t;
  };
  U.fmtShort = (s) => {
    if (!isFinite(s) || s < 0) s = 0;
    return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  };
  U.fmtBpm = (b) => (b && isFinite(b) ? (Math.round(b * 100) / 100).toFixed(1) : '---');
  U.fmtPct = (p) => (p > 0 ? '+' : '') + p.toFixed(1) + '%';

  U.AUDIO_RE = /\.(wav|wave|mp3|mp2|mp1|flac|ogg|oga|opus|spx|m4a|m4b|aac|wma|aif|aiff|aifc|mka|ape|wv|amr|ac3|eac3|dts|au|snd|caf|tta|ra|mpc|ofr|tak|w64|rf64|weba)$/i;
  U.isAudioFile = (f) =>
    !!f && ((f.type && f.type.indexOf('audio/') === 0) || U.AUDIO_RE.test(f.name || ''));

  // Anything ffmpeg can read is acceptable here; the app converts whatever the
  // browser cannot play on its own (mkv, avi, wmv, flv, mpg, ts, vob...).
  U.VIDEO_RE = /\.(mp4|m4v|mov|qt|webm|ogv|mkv|mk3d|avi|divx|wmv|asf|flv|f4v|mpg|mpeg|m2v|m1v|ts|mts|m2ts|tp|trp|vob|3gp|3g2|rm|rmvb|ogm|mxf|dv|wtv|amv)$/i;
  U.isVideoFile = (f) =>
    !!f && ((f.type && f.type.indexOf('video/') === 0) || U.VIDEO_RE.test(f.name || ''));
  U.isMediaFile = (f) => U.isAudioFile(f) || U.isVideoFile(f);

  // The one playability answer in the app: can the browser open this as video,
  // and how long is it? Takes a File or a URL (a clip the app converted).
  // Can this browser really play the picture? Metadata alone is not proof: a container
  // can open while its codec (HEVC without a hardware decoder, for instance) cannot be
  // decoded, so the clip is played muted for a moment and must put real frames on screen.
  U.probeVideo = (src) => {
    const own = typeof src !== 'string';
    const url = own ? URL.createObjectURL(src) : src;
    return new Promise((resolve) => {
      const v = document.createElement('video');
      let done = false;
      let timer = 0;
      let poll = 0;
      const finish = (ok, seconds) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(poll);
        try { v.pause(); } catch (e) { /* ignore */ }
        v.removeAttribute('src');
        try { v.load(); } catch (e) { /* ignore */ }
        if (own) URL.revokeObjectURL(url);
        resolve({ ok, seconds: seconds || 0 });
      };
      v.preload = 'auto';
      v.muted = true;
      v.playsInline = true;
      v.onerror = () => finish(false, 0);
      v.onloadedmetadata = () => {
        const seconds = isFinite(v.duration) ? v.duration : 0;
        if (!v.videoWidth) { finish(true, seconds); return; } // no picture to decode
        let tries = 0;
        const frames = () => {
          const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
          return q ? q.totalVideoFrames - q.corruptedVideoFrames : v.webkitDecodedFrameCount || 0;
        };
        const start = v.play();
        if (start && start.catch) start.catch(() => finish(true, seconds)); // autoplay refused: cannot tell, assume yes
        poll = setInterval(() => {
          tries++;
          if (frames() > 0 || v.currentTime > 0.05) finish(true, seconds);
          else if (tries > 40) finish(false, 0); // 4 s with no decoded frame
        }, 100);
      };
      timer = setTimeout(() => finish(false, 0), 12000);
      v.src = url;
    });
  };

  // HTML string -> element
  U.h = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  U.$ = (sel, root) => (root || document).querySelector(sel);
  U.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  U.store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem('neondeck:' + key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (e) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem('neondeck:' + key, JSON.stringify(value));
      } catch (e) {
        /* quota / private mode: ignore */
      }
    },
  };

  let toastTimer = 0;
  U.toast = (msg, kind) => {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.className = 'toast';
    }, 2600);
  };

  // Send a diagnostic line to the launcher, which appends it to tdj-log.txt.
  U.report = (msg) => {
    try {
      fetch('/log', {
        method: 'POST',
        headers: { 'x-tdj-convert': '1' },
        body: String(msg).slice(0, 4000),
      }).catch(() => {});
    } catch (e) {
      /* logging must never break the app */
    }
  };

  U.download = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };

  // 16-bit PCM WAV from planar float channels.
  U.encodeWav = (channels, sampleRate) => {
    const numCh = channels.length;
    const len = channels[0].length;
    const bytes = 44 + len * numCh * 2;
    const view = new DataView(new ArrayBuffer(bytes));
    const str = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    str(0, 'RIFF');
    view.setUint32(4, bytes - 8, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numCh, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numCh * 2, true);
    view.setUint16(32, numCh * 2, true);
    view.setUint16(34, 16, true);
    str(36, 'data');
    view.setUint32(40, len * numCh * 2, true);
    let off = 44;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < numCh; c++) {
        let s = channels[c][i];
        s = s < -1 ? -1 : s > 1 ? 1 : s;
        view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        off += 2;
      }
    }
    return new Blob([view], { type: 'audio/wav' });
  };

  // Decode anything the browser knows, and hand the rest to the local converter.
  // WMA (also ape/wv/amr/ac3/dts) has no browser decoder at all, so ffmpeg does it.
  // Hand a video the browser cannot open to the app's own converter; it comes
  // back as /media/<id>.mp4, which the deck streams (with seeking) from there.
  U.convertVideo = async (file) => {
    let res;
    try {
      res = await fetch('/video?name=' + encodeURIComponent(file.name || 'input.mp4'), {
        method: 'POST',
        headers: { 'x-tdj-convert': '1' },
        body: file,
      });
    } catch (e) {
      const err = new Error('converter unreachable');
      err.code = 'noconverter';
      throw err;
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const err = new Error(detail || 'could not convert (' + res.status + ')');
      if (res.status === 503) err.code = 'noconverter';
      throw err;
    }
    return res.json();
  };

  U.convertToWav = async (file) => {
    let res;
    try {
      res = await fetch('/convert?name=' + encodeURIComponent(file.name || 'input'), {
        method: 'POST',
        headers: { 'x-tdj-convert': '1' },
        body: file,
      });
    } catch (e) {
      const err = new Error('converter unreachable');
      err.code = 'noconverter';
      throw err;
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const err = new Error(detail || 'convert failed (' + res.status + ')');
      if (res.status === 503) err.code = 'noconverter';
      throw err;
    }
    return await res.arrayBuffer();
  };

  U.decodeAny = async (ctx, file, data) => {
    const bytes = data || (await file.arrayBuffer());
    try {
      return await ctx.decodeAudioData(bytes.slice(0));
    } catch (nativeErr) {
      const wav = await U.convertToWav(file);
      try {
        return await ctx.decodeAudioData(wav);
      } catch (e) {
        throw new Error('converted audio still would not decode: ' + nativeErr.message);
      }
    }
  };

  DJ.util = U;
})();
