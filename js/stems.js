/* AI stems: asks the launcher to separate each track loaded on a deck into
   instrumental + vocals (UVR MDX-Net), follows its progress, and hands the
   4-channel result to the deck. Until it is ready the deck keeps the filter
   version of ACAPELLA / INSTRUMENTAL. Separation runs once per track; the
   launcher caches the result, so the next load of the same file is instant. */
(function () {
  'use strict';
  const DJ = window.DJ;
  const U = DJ.util;

  class StemService {
    constructor(app) {
      this.app = app;
      this.available = null; // unknown until the first answer
    }

    async request(deck) {
      const track = deck.track;
      if (!track || this.available === false) return;
      const file = (this.app.library && (await this.app.library.fileFor(track))) || track.file;
      if (!file || deck.track !== track) return;
      deck.aiState = { state: 'uploading', progress: 0 };
      this.app.onDeckState(deck);
      let job;
      try {
        const r = await fetch('/stems?name=' + encodeURIComponent(file.name || track.name || 'track'), {
          method: 'POST',
          headers: { 'x-tdj-convert': '1' },
          body: file,
        });
        job = await r.json();
        if (r.status === 503) {
          this.available = false;
          deck.aiState = null;
          this.app.onDeckState(deck);
          U.report && U.report('stems: ' + (job.error || 'not available'));
          return;
        }
        if (!r.ok || !job.id) throw new Error(job.error || 'HTTP ' + r.status);
        this.available = true;
      } catch (err) {
        // Not served by the launcher (opened as a plain page): no AI stems.
        deck.aiState = null;
        this.app.onDeckState(deck);
        return;
      }
      // Follow the job until it is done, failed, or the deck loads something else.
      while (job.state !== 'done') {
        if (deck.track !== track) return;
        if (job.state === 'failed' || job.state === 'unknown') {
          deck.aiState = { state: 'failed', error: job.error || '' };
          this.app.onDeckState(deck);
          U.toast('Deck ' + deck.id + ': AI stems failed - ' + (job.error || 'see tdj-log.txt'), 'bad');
          return;
        }
        deck.aiState = { state: job.state, progress: job.progress || 0 };
        this.app.onDeckState(deck);
        await new Promise((r) => setTimeout(r, 800));
        try {
          job = await (await fetch('/stems/status?id=' + job.id, { cache: 'no-store' })).json();
        } catch (err) {
          job = { state: 'failed', error: 'launcher stopped answering' };
        }
      }
      if (deck.track !== track) return;
      deck.aiState = { state: 'loading', progress: 1 };
      this.app.onDeckState(deck);
      try {
        const data = await (await fetch('/stems/file?id=' + job.id, { cache: 'no-store' })).arrayBuffer();
        const buf = await this.app.engine.ctx.decodeAudioData(data);
        if (deck.track !== track) return;
        if (buf.numberOfChannels !== 4 || Math.abs(buf.duration - deck.duration) > 0.5) {
          throw new Error('stems do not match the track (' + buf.numberOfChannels + ' ch, ' + buf.duration.toFixed(1) + ' s)');
        }
        deck.setAiBuffer(buf);
        U.toast('Deck ' + deck.id + ': AI stems ready - ACAPELLA / INSTRUMENTAL now fully separate', 'ok');
      } catch (err) {
        deck.aiState = { state: 'failed', error: err.message };
        this.app.onDeckState(deck);
        U.toast('Deck ' + deck.id + ': AI stems could not load - ' + err.message, 'bad');
      }
    }

    // Short text for the deck: '', 'AI 37%', 'AI ✓', 'AI ✗'.
    label(deck) {
      const s = deck.aiState;
      if (!s) return '';
      if (s.state === 'done') return 'AI STEMS ✓';
      if (s.state === 'failed') return 'AI STEMS ✗';
      if (s.state === 'queued') return 'AI STEMS QUEUED';
      if (s.state === 'uploading') return 'AI STEMS …';
      if (s.state === 'loading') return 'AI STEMS 100%';
      return 'AI STEMS ' + Math.round((s.progress || 0) * 100) + '%';
    }
  }

  DJ.StemService = StemService;
})();
