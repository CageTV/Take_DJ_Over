// Video Studio backend: browse the PC, read a film's streams, build a preview
// copy, and cut clips with ffmpeg. Nothing is uploaded: the launcher reads the
// original by its path, so a 4 GB movie costs nothing to open.
// Projects live in "Video Projects/<name>/" next to the app: Clips/ and proxy/.
import { readdir, stat, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, basename, dirname, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';

const VIDEO_EXT = new Set([
  '.mkv', '.mp4', '.m4v', '.mov', '.avi', '.wmv', '.flv', '.webm', '.mpg', '.mpeg', '.ts', '.m2ts', '.mts',
  '.vob', '.ogv', '.3gp', '.divx', '.asf', '.rm', '.rmvb', '.f4v',
]);

export function createVideoStudio({ root, ffmpegPath, mediaFiles, log, touch }) {
  const projectsRoot = join(root, 'Video Projects');
  const jobs = new Map();

  const json = (res, code, body) =>
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));

  const readJson = (req) =>
    new Promise((ok, bad) => {
      let s = '';
      req.on('data', (c) => {
        s += c;
        if (s.length > 100000) { bad(new Error('body too large')); req.destroy(); }
      });
      req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { bad(e); } });
      req.on('error', bad);
    });

  const cleanName = (s, fallback) =>
    String(s || '').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80) || fallback;

  const isVideo = (p) => VIDEO_EXT.has(extname(p).toLowerCase());

  function registerMedia(file) {
    const id = createHash('sha1').update(file).digest('hex').slice(0, 16) + '.mp4';
    mediaFiles.set(id, file);
    return '/converted/' + id;
  }

  async function projectDirs(name) {
    const base = join(projectsRoot, cleanName(name, 'My Project'));
    const dirs = { base, clips: join(base, 'Clips'), proxy: join(base, 'proxy') };
    await mkdir(dirs.clips, { recursive: true });
    await mkdir(dirs.proxy, { recursive: true });
    return dirs;
  }

  /* ----------------------------------------------------------------- probe */

  function runCapture(args, ms) {
    return new Promise((ok) => {
      const child = spawn(ffmpegPath, args, { windowsHide: true });
      let err = '';
      const t = setTimeout(() => child.kill(), ms);
      child.stderr.on('data', (c) => { if (err.length < 60000) err += c.toString(); });
      child.on('error', (e) => { clearTimeout(t); ok({ code: -2, stderr: e.message }); });
      child.on('close', (code) => { clearTimeout(t); ok({ code, stderr: err }); });
    });
  }

  async function probe(file) {
    const { stderr } = await runCapture(['-hide_banner', '-i', file], 30000);
    const out = { duration: 0, fps: 0, video: null, audio: [], subs: 0 };
    const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
    if (d) out.duration = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
    const blocks = stderr.split(/\n(?=\s*Stream #)/);
    let ai = 0;
    for (const b of blocks) {
      const first = b.split(/\r?\n/)[0];
      const m = /^\s*Stream #0:(\d+)(?:\(([^)]*)\))?[^:]*:\s*(Video|Audio|Subtitle):\s*(.*)$/.exec(first);
      if (!m) continue;
      const kind = m[3];
      const rest = m[4];
      if (kind === 'Video' && !out.video && !/attached pic/i.test(rest)) {
        const size = /(\d{2,5})x(\d{2,5})/.exec(rest);
        const fps = /(\d+(?:\.\d+)?)\s*fps/.exec(rest);
        out.video = {
          codec: (/^([a-z0-9_]+)/i.exec(rest) || [])[1] || '',
          width: size ? Number(size[1]) : 0,
          height: size ? Number(size[2]) : 0,
        };
        out.fps = fps ? Number(fps[1]) : 25;
      } else if (kind === 'Audio') {
        const ch = /\b(mono|stereo|5\.1|7\.1|2\.1|quad)/i.exec(rest);
        const t = /title\s*:\s*(.+)/.exec(b.split(/\r?\n/).slice(1).join('\n'));
        out.audio.push({
          index: ai++,
          lang: m[2] || '',
          codec: (/^([a-z0-9_]+)/i.exec(rest) || [])[1] || '',
          channels: ch ? ch[1] : '',
          title: t ? t[1].trim() : '',
          isDefault: /\(default\)/i.test(rest),
        });
      } else if (kind === 'Subtitle') {
        out.subs++;
      }
    }
    const eng = out.audio.find((a) => /^(eng|en)$/i.test(a.lang));
    out.preferred = eng ? eng.index : 0;
    return out;
  }

  /* ------------------------------------------------------------------ jobs */

  function startJob(args, duration, kind, onDone) {
    const id = randomUUID().replace(/-/g, '').slice(0, 12);
    const job = { id, kind, state: 'running', progress: 0, error: '', result: null, started: Date.now() };
    jobs.set(id, job);
    const child = spawn(ffmpegPath, ['-nostats', '-progress', 'pipe:1', ...args], { windowsHide: true });
    let err = '';
    let buf = '';
    child.stdout.on('data', (c) => {
      buf += c.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
        if (m && duration > 0) job.progress = Math.max(0, Math.min(0.99, Number(m[1]) / 1e6 / duration));
      }
    });
    child.stderr.on('data', (c) => { if (err.length < 4000) err += c.toString(); });
    child.on('error', (e) => { job.state = 'error'; job.error = e.message; });
    child.on('close', async (code) => {
      if (job.state === 'error') return;
      if (code !== 0) {
        job.state = 'error';
        job.error = err.slice(-600) || 'ffmpeg exited ' + code;
        log('vstudio ' + kind + ' failed: ' + job.error.slice(-300));
        return;
      }
      try {
        job.result = await onDone();
        job.progress = 1;
        job.state = 'done';
        log('vstudio ' + kind + ' done in ' + (Date.now() - job.started) + 'ms');
      } catch (e) {
        job.state = 'error';
        job.error = String((e && e.message) || e);
      }
    });
    job.child = child;
    return job;
  }

  const pub = (j) => ({ id: j.id, kind: j.kind, state: j.state, progress: j.progress, error: j.error, result: j.result });

  /* ---------------------------------------------------------------- routes */

  async function browse(res, url) {
    let p = String(url.searchParams.get('path') || '');
    if (!p) {
      const drives = [];
      for (let c = 65; c <= 90; c++) {
        const d = String.fromCharCode(c) + ':\\';
        if (existsSync(d)) drives.push({ name: d, path: d });
      }
      const quick = [];
      for (const sub of ['Videos', 'Downloads', 'Desktop', 'Documents']) {
        const q = join(homedir(), sub);
        if (existsSync(q)) quick.push({ name: sub, path: q });
      }
      return json(res, 200, { path: '', parent: null, drives, quick, dirs: [], files: [] });
    }
    p = resolve(p);
    const info = await stat(p).catch(() => null);
    if (!info || !info.isDirectory()) return json(res, 404, { error: 'folder not found' });
    const entries = await readdir(p, { withFileTypes: true }).catch((e) => {
      throw new Error('cannot read this folder: ' + e.code);
    });
    const dirs = [];
    const files = [];
    for (const e of entries) {
      if (e.name.startsWith('$') || e.name === 'System Volume Information') continue;
      if (e.isDirectory()) dirs.push({ name: e.name, path: join(p, e.name) });
      else if (e.isFile() && isVideo(e.name)) {
        const st = await stat(join(p, e.name)).catch(() => null);
        if (st) files.push({ name: e.name, path: join(p, e.name), size: st.size });
      }
    }
    const cmp = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    dirs.sort(cmp);
    files.sort(cmp);
    const parent = dirname(p) === p ? '' : dirname(p);
    return json(res, 200, { path: p, parent, dirs, files });
  }

  async function proxy(res, body) {
    const file = resolve(String(body.path || ''));
    if (!isVideo(file) || !existsSync(file)) return json(res, 404, { error: 'video not found' });
    const info = await probe(file);
    if (!info.video) return json(res, 422, { error: 'no picture stream found in this file' });
    const dirs = await projectDirs(body.project);
    const st = await stat(file);
    const audio = Number.isInteger(body.audio) ? body.audio : info.preferred;
    const key = createHash('sha1').update(file + '|' + st.size + '|' + st.mtimeMs).digest('hex').slice(0, 12);
    const dst = join(dirs.proxy, key + '_a' + (audio < 0 ? 'x' : audio) + '.mp4');
    const meta = { duration: info.duration, fps: info.fps, video: info.video, audio: info.audio, preferred: info.preferred };
    if (existsSync(dst)) {
      const j = { id: 'ready' + key, kind: 'proxy', state: 'done', progress: 1, error: '', result: { url: registerMedia(dst), ...meta, audioIndex: audio } };
      jobs.set(j.id, j);
      return json(res, 200, pub(j));
    }
    const copyable = info.video.codec === 'h264' && info.video.height <= 1088;
    const tmp = dst + '.part.mp4';
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-map', '0:v:0'];
    if (audio >= 0) args.push('-map', '0:a:' + audio);
    args.push('-sn', '-dn');
    if (copyable) args.push('-c:v', 'copy');
    else args.push('-vf', 'scale=-2:720', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p');
    if (audio >= 0) args.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000');
    args.push('-movflags', '+faststart', '-f', 'mp4', tmp);
    const job = startJob(args, info.duration, 'proxy', async () => {
      await rename(tmp, dst);
      return { url: registerMedia(dst), ...meta, audioIndex: audio };
    });
    return json(res, 200, pub(job));
  }

  async function exportClip(res, body) {
    const file = resolve(String(body.path || ''));
    if (!isVideo(file) || !existsSync(file)) return json(res, 404, { error: 'video not found' });
    const start = Math.max(0, Number(body.start) || 0);
    const end = Number(body.end) || 0;
    const dur = end - start;
    if (!(dur > 0.05)) return json(res, 400, { error: 'the clip has no length: set the OUT point after the IN point' });
    const dirs = await projectDirs(body.project);
    const base = cleanName(body.name, 'clip');
    let out = join(dirs.clips, base + '.mp4');
    for (let n = 2; existsSync(out); n++) out = join(dirs.clips, base + ' ' + n + '.mp4');
    const audio = Number.isInteger(body.audio) ? body.audio : 0;
    const height = [0, 480, 720, 1080].includes(Number(body.height)) ? Number(body.height) : 0;
    const fade = Math.max(0, Math.min(5, Number(body.fade) || 0));
    // Exact is the default. Fast stream-copies the picture, so it can only start on a keyframe.
    const exact = body.mode !== 'fast' || height > 0 || fade > 0;
    const f = Math.min(fade, dur / 2);
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-ss', start.toFixed(3), '-i', file, '-t', dur.toFixed(3), '-map', '0:v:0'];
    if (audio >= 0) args.push('-map', '0:a:' + audio);
    args.push('-sn', '-dn', '-map_metadata', '-1');
    const vf = [];
    if (height > 0) vf.push('scale=-2:' + height);
    if (fade > 0) vf.push('fade=t=in:st=0:d=' + f.toFixed(2), 'fade=t=out:st=' + (dur - f).toFixed(3) + ':d=' + f.toFixed(2));
    if (exact) {
      args.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p');
      if (vf.length) args.push('-vf', vf.join(','));
    } else {
      args.push('-c:v', 'copy', '-avoid_negative_ts', 'make_zero');
    }
    if (audio >= 0) {
      args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000');
      if (fade > 0) args.push('-af', 'afade=t=in:st=0:d=' + f.toFixed(2) + ',afade=t=out:st=' + (dur - f).toFixed(3) + ':d=' + f.toFixed(2));
    }
    args.push('-movflags', '+faststart', '-f', 'mp4', out + '.part');
    const job = startJob(args, dur, 'export', async () => {
      await rename(out + '.part', out);
      const st = await stat(out);
      return { name: basename(out), path: out, bytes: st.size, url: registerMedia(out), mode: exact ? 'exact' : 'fast', start, end };
    });
    return json(res, 200, pub(job));
  }

  async function clips(res, url) {
    const dirs = await projectDirs(url.searchParams.get('project'));
    const names = (await readdir(dirs.clips).catch(() => [])).filter((n) => /\.mp4$/i.test(n));
    const list = [];
    for (const n of names) {
      const p = join(dirs.clips, n);
      const st = await stat(p).catch(() => null);
      if (st) list.push({ name: n, bytes: st.size, at: st.mtimeMs, url: registerMedia(p) });
    }
    list.sort((a, b) => b.at - a.at);
    return json(res, 200, { folder: dirs.clips, clips: list });
  }

  async function projects(res) {
    await mkdir(projectsRoot, { recursive: true });
    const names = (await readdir(projectsRoot, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    return json(res, 200, { root: projectsRoot, projects: names });
  }

  async function handle(req, res, url) {
    if (req.headers['x-tdj-convert'] !== '1') return json(res, 403, { error: 'forbidden' });
    touch();
    try {
      const route = url.pathname.slice(3);
      if (route === '/browse') return await browse(res, url);
      if (route === '/projects') return await projects(res);
      if (route === '/clips') return await clips(res, url);
      if (route === '/job') {
        const j = jobs.get(String(url.searchParams.get('id') || ''));
        return j ? json(res, 200, pub(j)) : json(res, 404, { error: 'unknown job' });
      }
      if (req.method !== 'POST') return json(res, 405, { error: 'POST required' });
      const body = await readJson(req);
      if (route === '/probe') {
        const f = resolve(String(body.path || ''));
        if (!isVideo(f) || !existsSync(f)) return json(res, 404, { error: 'video not found' });
        return json(res, 200, await probe(f));
      }
      if (route === '/proxy') return await proxy(res, body);
      if (route === '/export') return await exportClip(res, body);
      if (route === '/cancel') {
        const j = jobs.get(String(body.id || ''));
        if (j && j.child && j.state === 'running') { j.state = 'error'; j.error = 'cancelled'; j.child.kill(); }
        return json(res, 200, { ok: true });
      }
      if (route === '/reveal') {
        const dirs = await projectDirs(body.project);
        spawn('explorer.exe', [dirs.clips], { stdio: 'ignore' }).unref();
        return json(res, 200, { ok: true, folder: dirs.clips });
      }
      return json(res, 404, { error: 'unknown route' });
    } catch (err) {
      log('vstudio error: ' + (err && err.message));
      return json(res, 500, { error: String((err && err.message) || err) });
    }
  }

  return { handle, probe };
}
