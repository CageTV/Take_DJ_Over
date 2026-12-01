/* Eight remix pads: drop a sample in, click to fire, click again to stop. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;
  const COUNT = 8;

  class Sampler {
    constructor(app) {
      this.app = app;
      this.pads = new Array(COUNT).fill(null); // {name, buffer, gain, voice, trackId}
      this.sync = true;
      this.loopMode = false;
      this.layer = false;
      this.el = null;
      this.grid = null;
    }

    mount(el) {
      this.el = el;
      el.innerHTML =
        '<div class="sampler-head">' +
        '<span class="grow"></span>' +
        '<button class="chip" data-act="sync" title="Fire pads on the next beat of the playing deck">SYNC</button>' +
        '<button class="chip" data-act="loop" title="Loop the sample instead of playing it once">LOOP</button>' +
        '<button class="chip" data-act="layer" title="Let several pads play at the same time">LAYER</button>' +
        '<button class="chip" data-act="stop" title="Stop every pad">STOP</button>' +
        '</div>' +
        '<div class="sampler-grid" data-ref="grid"></div>';

      this.grid = el.querySelector('[data-ref="grid"]');
      const chip = (act) => el.querySelector('[data-act="' + act + '"]');

      chip('sync').addEventListener('click', () => {
        this.sync = !this.sync;
        this.paintHead();
        U.toast(this.sync ? 'Pads fire on the beat' : 'Pads fire instantly');
      });
      chip('loop').addEventListener('click', () => {
        this.loopMode = !this.loopMode;
        this.paintHead();
        U.toast(this.loopMode ? 'Pads loop — click the pad again to stop it' : 'Pads play once — click while playing to stop');
      });
      chip('layer').addEventListener('click', () => {
        this.layer = !this.layer;
        this.paintHead();
        U.toast(this.layer ? 'Pads layer — several can play at once' : 'One pad at a time — a new pad stops the last one');
      });
      chip('stop').addEventListener('click', () => this.stopAll());

      for (let i = 0; i < COUNT; i++) this.buildPad(i);
      this.paintHead();
      this.render();
    }

    buildPad(i) {
      const b = U.h(
        '<button class="spad" data-pad="' + i + '" draggable="false">' +
          '<span class="idx">' + String(i + 1).padStart(2, '0') + '</span>' +
          '<span class="name">empty</span>' +
          '</button>'
      );
      b.addEventListener('click', (e) => {
        if (e.shiftKey) this.clearPad(i);
        else this.togglePad(i);
      });
      b.addEventListener('dragenter', (e) => {
        e.preventDefault();
        b.classList.add('dragover');
      });
      b.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) {
          try {
            e.dataTransfer.dropEffect = 'copy';
          } catch (err) {}
        }
        b.classList.add('dragover');
      });
      b.addEventListener('dragleave', () => b.classList.remove('dragover'));
      b.addEventListener('drop', (e) => this.onDrop(i, e));
      this.grid.appendChild(b);
    }

    paintHead() {
      if (!this.el) return;
      const set = (act, on) => {
        const b = this.el.querySelector('[data-act="' + act + '"]');
        if (b) b.classList.toggle('on', on);
      };
      set('sync', this.sync);
      set('loop', this.loopMode);
      set('layer', this.layer);
      set('stop', this.anyPlaying());
    }

    anyPlaying() {
      return this.pads.some((p) => !!(p && p.voice));
    }

    usesTrack(trackId) {
      return this.pads.some((p) => !!(p && p.trackId === trackId));
    }

    render() {
      if (!this.grid) return;
      Array.from(this.grid.children).forEach((b, i) => {
        const pad = this.pads[i];
        const filled = !!(pad && pad.buffer);
        const playing = !!(pad && pad.voice);
        b.classList.toggle('filled', filled);
        b.classList.toggle('playing', playing);
        b.querySelector('.name').textContent = filled ? pad.name : 'empty';
        b.title = !filled
          ? 'Drop an audio file here, or drag a track from the library'
          : pad.name + (playing ? ' — click to stop' : ' — click to fire') + ', shift-click to clear';
      });
      this.paintHead();
    }

    /* ------------------------------------------------------------ loading */

    async loadPad(i, file) {
      const btn = this.grid && this.grid.children[i];
      if (btn) btn.classList.add('loading');
      this.stopPad(i);
      try {
        const buffer = await U.decodeAny(this.app.engine.ctx, file, await file.arrayBuffer());
        this.pads[i] = {
          name: file.name.replace(/\.[^.]+$/, ''),
          buffer,
          gain: 0.9,
          voice: null,
          trackId: 0,
        };
        U.toast('Pad ' + (i + 1) + ' ← ' + this.pads[i].name + ' · ' + U.fmtShort(buffer.duration), 'ok');
      } catch (err) {
        U.toast(
          err && err.code === 'noconverter'
            ? 'That format needs runtime\\ffmpeg.exe'
            : 'Could not load ' + (file && file.name ? file.name : 'sample'),
          'bad'
        );
      } finally {
        if (btn) btn.classList.remove('loading');
        this.render();
      }
    }

    async setPadFromTrack(i, track) {
      const btn = this.grid && this.grid.children[i];
      if (btn) btn.classList.add('loading');
      this.stopPad(i);
      try {
        await this.app.library.ensureBuffer(track);
        this.pads[i] = { name: track.name, buffer: track.buffer, gain: 0.9, voice: null, trackId: track.id };
        U.toast('Pad ' + (i + 1) + ' ← ' + track.name, 'ok');
      } catch (err) {
        U.toast('Could not put ' + track.name + ' on pad ' + (i + 1), 'bad');
      } finally {
        if (btn) btn.classList.remove('loading');
        this.render();
      }
    }

    onDrop(i, e) {
      e.preventDefault();
      e.stopPropagation();
      const btn = this.grid && this.grid.children[i];
      if (btn) btn.classList.remove('dragover');
      const overlay = document.getElementById('drop-overlay');
      if (overlay) overlay.classList.remove('show');

      const dt = e.dataTransfer;
      if (!dt) return;

      let trackId = 0;
      try {
        trackId = Number(dt.getData('application/x-tdj-track') || 0);
      } catch (err) {}
      if (!trackId) {
        // a plain text drag from outside the page is not a track id
        try {
          const raw = dt.getData('text/plain');
          if (raw && dt.types && Array.from(dt.types).indexOf('Files') < 0) trackId = Number(raw) || 0;
        } catch (err) {}
      }
      if (trackId) {
        const track = this.app.library && this.app.library.tracks.find((t) => t.id === trackId);
        if (track) {
          this.setPadFromTrack(i, track);
          return;
        }
      }

      const files = Array.from(dt.files || []);
      if (!files.length) {
        U.toast('Drop an audio file here, or drag a track over from the library', 'bad');
        return;
      }
      const audio = files.filter((f) => U.isAudioFile(f));
      if (!audio.length) {
        U.toast(
          files.some((f) => U.isVideoFile(f))
            ? 'Video goes on a deck, or on a VIDEO tab pad'
            : 'That drop has no audio files in it',
          'bad'
        );
        return;
      }
      this.loadPadsFromFiles(i, audio);
    }

    async loadPadsFromFiles(startIndex, files) {
      const room = COUNT - startIndex;
      const list = files.slice(0, room);
      for (let n = 0; n < list.length; n++) await this.loadPad(startIndex + n, list[n]);
      const extra = files.length - list.length;
      if (extra > 0) {
        U.toast(list.length + ' pads filled, ' + extra + ' more sent to the library');
        this.app.library.addFiles(files.slice(list.length));
      }
    }

    /* ---------------------------------------------------------- transport */

    startDelay() {
      const ctx = this.app.engine.ctx;
      const now = ctx.currentTime + 0.012;
      if (!this.sync) return now;
      const deck = this.app.decks[this.app.activeDeck];
      if (!deck || !deck.loaded || !deck.playing || !deck.bpm) return now;
      const beat = 60 / (deck.effectiveBpm || deck.bpm);
      const pos = deck.position;
      const next = Math.ceil(pos / beat) * beat;
      const delay = (next - pos) / (deck.rate || 1);
      return now + U.clamp(delay, 0, beat);
    }

    togglePad(i) {
      const pad = this.pads[i];
      if (pad && pad.voice) {
        this.stopPad(i);
        return;
      }
      this.firePad(i);
    }

    firePad(i) {
      const pad = this.pads[i];
      const btn = this.grid && this.grid.children[i];
      if (btn) {
        btn.classList.add('hit');
        setTimeout(() => btn.classList.remove('hit'), 110);
      }
      if (!pad || !pad.buffer) {
        U.toast('Pad ' + (i + 1) + ' is empty — drop an audio file on it', 'bad');
        return;
      }
      if (!this.layer) this.stopAll(i);

      const ctx = this.app.engine.ctx;
      const src = ctx.createBufferSource();
      src.buffer = pad.buffer;
      src.loop = !!this.loopMode;
      const gain = ctx.createGain();
      gain.gain.value = pad.gain;
      src.connect(gain);
      gain.connect(this.app.engine.masterIn);

      const voice = { src, gain };
      pad.voice = voice;
      src.onended = () => {
        if (pad.voice === voice) {
          pad.voice = null;
          this.render();
        }
        try {
          src.disconnect();
          gain.disconnect();
        } catch (err) {}
      };
      try {
        src.start(this.startDelay());
      } catch (err) {
        pad.voice = null;
        try {
          src.disconnect();
          gain.disconnect();
        } catch (e) {}
        U.toast('Could not play pad ' + (i + 1), 'bad');
      }
      this.render();
    }

    stopPad(i, fade) {
      const pad = this.pads[i];
      if (!pad || !pad.voice) return;
      const voice = pad.voice;
      pad.voice = null;
      const ctx = this.app.engine.ctx;
      const now = ctx.currentTime;
      const f = fade || 0.025;
      try {
        const g = voice.gain.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(Math.max(0.0001, g.value), now);
        g.exponentialRampToValueAtTime(0.0001, now + f);
        voice.src.stop(now + f + 0.01);
      } catch (err) {}
      this.render();
    }

    stopAll(except) {
      const keep = typeof except === 'number' ? except : -1;
      for (let i = 0; i < COUNT; i++) if (i !== keep) this.stopPad(i, 0.04);
      this.render();
    }

    clearPad(i) {
      this.stopPad(i);
      this.pads[i] = null;
      this.render();
      U.toast('Pad ' + (i + 1) + ' cleared');
    }
  }

  DJ.Sampler = Sampler;
})();
