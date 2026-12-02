// Take DJ Over portable launcher: one double-click, no install, no console.
// Serves this folder on 127.0.0.1, opens Chrome/Edge, quits when the tab is closed.
import { createServer } from 'node:http';
import { readFile, stat, appendFile, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const root = resolve(import.meta.dirname);
const host = '127.0.0.1';
const argv = process.argv.slice(2);
const noOpen = argv.includes('--no-open');
const portArg = (() => {
  const i = argv.indexOf('--port');
  const v = i >= 0 ? Number(argv[i + 1]) : NaN;
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
})();

const IDLE_EXIT_MS = 30000;    // no contact from the page -> shut down
const START_GRACE_MS = 90000;  // never exit before the browser had a chance
const bootedAt = Date.now();
let lastContact = Date.now();

const logFile = join(root, 'tdj-log.txt');
const log = (msg) => { appendFile(logFile, new Date().toISOString() + ' ' + msg + '\r\n').catch(() => {}); };

// Windows owns the channel layout and the browser cannot see it: Web Audio only
// reports how many channels the endpoint offers. A four-channel endpoint set up
// as 4.0 with a centre and a sub folds 3-4 back into the main pair, which is the
// opposite of a headphone pair - so the launcher asks Windows directly and both
// the log line and the DIAG panel repeat what it answered.
const LAYOUTS = {
  0x3: 'stereo, front L/R',
  0xf: '4.0, front L/R + centre + sub',
  0x33: 'quad, front L/R + rear L/R',
  0x37: '5.1',
  0x3f: '5.1',
  0x63f: '7.1',
};
const describeMask = (mask) => LAYOUTS[mask] || 'unrecognised layout';

const ENDPOINT_PS = [
  // Forward slashes: a backslash path through powershell -Command loses its
  // separators (measured), and the registry provider accepts slashes.
  "$out=@(); $base='HKLM:/SOFTWARE/Microsoft/Windows/CurrentVersion/MMDevices/Audio/Render'",
  "foreach($k in Get-ChildItem $base){",
  " $p=Get-Item (Join-Path $k.PSPath 'Properties'); if(-not $p){continue}",
  " if((Get-ItemProperty $k.PSPath).DeviceState -ne 1){continue}",
  " $names=$p.GetValueNames()",
  " $gn=$names|Where-Object{$_ -like '*{a45c254e-df1c-4efd-8020-67d146a850e0},2'}|Select-Object -First 1",
  " $gf=$names|Where-Object{$_ -like '*{f19f064d-082c-4e27-bc73-6882a1bb8e4c},0'}|Select-Object -First 1",
  " $name=if($gn){$p.GetValue($gn)}else{'unnamed'}",
  " $blob=@(); if($gf){foreach($v in $p.GetValue($gf)){$blob+=[byte]$v}}",
  " $ch=0; $mask=0",
  " if($blob.Length -ge 32){$ch=[BitConverter]::ToUInt16($blob,10);$mask=[BitConverter]::ToUInt32($blob,28)}",
  " $out+=[pscustomobject]@{id=$k.PSChildName;name=$name;channels=$ch;mask=[int64]$mask}",
  "}",
  "ConvertTo-Json -InputObject @($out) -Compress",
].join('; ');

let endpointCache = { at: 0, data: null };
function windowsEndpoints() {
  if (endpointCache.data && Date.now() - endpointCache.at < 5000) return endpointCache.data;
  try {
    const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ENDPOINT_PS], {
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true,
    });
    const raw = (run.stdout || '').trim();
    if (!raw && run.stderr) throw new Error(run.stderr.trim().slice(0, 200));
    const parsed = raw ? JSON.parse(raw) : [];
    const list = (Array.isArray(parsed) ? parsed : [parsed]).map((e) => ({
      id: e.id,
      name: e.name,
      channels: e.channels,
      mask: e.mask,
      layout: describeMask(e.mask),
    }));
    endpointCache = { at: Date.now(), data: { endpoints: list } };
    return endpointCache.data;
  } catch (err) {
    endpointCache = { at: Date.now(), data: { endpoints: [], error: String((err && err.message) || err) } };
    return endpointCache.data;
  }
}

// Chrome reads Windows' default output when the page opens, and a device that
// is not the default is never the one whose channels Web Audio gets: sitting on
// the desktop card is exactly why the Go's headphone pair looks absent. So the
// launcher points Windows at the controller before the browser starts - the
// whole app depends on those four channels being the ones the browser sees.
function ensureControllerDefault() {
  const info = windowsEndpoints();
  // Windows names the controller's endpoint "Speakers" - the model name lives on
  // the device, not the endpoint - so it is identified by having four channels,
  // which no other active render endpoint on this machine has.
  const go = (info.endpoints || []).find(
    (e) => Number(e.channels) >= 4 && /speakers|numark|mixtrack|mix track/i.test(e.name || '') && e.id
  );
  if (!go) {
    log('default output: no four-channel controller endpoint found - Windows left alone');
    return false;
  }
  const script = join(root, 'tools', 'set-default-output.ps1');
  if (!existsSync(script)) {
    log('default output: tools/set-default-output.ps1 is missing - Windows left alone');
    return false;
  }
  const deviceId = '{0.0.0.00000000}.' + go.id;
  const run = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-EndpointId', deviceId],
    { encoding: 'utf8', timeout: 30000, windowsHide: true }
  );
  const out = ((run.stdout || '') + ' ' + (run.stderr || '')).trim().replace(/\s+/g, ' ');
  log(
    'default output: ' + go.name + ' -> ' +
      (run.status === 0 ? 'Windows default now' : 'FAILED (exit ' + run.status + ')') +
      (out ? ' [' + out.slice(0, 300) + ']' : '')
  );
  endpointCache = { at: 0, data: null };
  return run.status === 0;
}

const describeEndpoints = (info) =>
  info.endpoints.length
    ? info.endpoints
        .map((e) => e.name + ' - ' + e.channels + ' ch, mask 0x' + Number(e.mask).toString(16) + ' (' + e.layout + ')')
        .join(' | ')
    : 'unreadable' + (info.error ? ' (' + info.error + ')' : '');



const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://' + host);
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    if (url.pathname === '/endpoint') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(windowsEndpoints()));
      return;
    }
    if (url.pathname === '/beat') {
      lastContact = Date.now();
      res.writeHead(204).end();
      return;
    }
    if (url.pathname === '/convert') {
      await handleConvert(req, res, url);
      return;
    }
    if (url.pathname === '/video') {
      await handleVideo(req, res, url);
      return;
    }
    // Deliberately not /media/ - that is where the app's own artwork lives.
    if (url.pathname.startsWith('/converted/')) {
      await handleMedia(req, res, url);
      return;
    }
    if (url.pathname === '/log') {
      await handleLog(req, res);
      return;
    }
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const info = await stat(file);
    if (!info.isFile()) {
      res.writeHead(404).end('not found');
      return;
    }
    const body = await readFile(file);
    lastContact = Date.now();
    res.writeHead(200, {
      'content-type': types[extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
      'content-length': body.length,
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
});

function listenOn(port) {
  return new Promise((ok, bad) => {
    const onError = (err) => { server.removeListener('listening', onListening); bad(err); };
    const onListening = () => { server.removeListener('error', onError); ok(server.address().port); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

async function findPort() {
  const wanted = portArg || 8099;
  const candidates = [];
  for (let i = 0; i < 6; i++) candidates.push(wanted + i);
  candidates.push(0);
  for (const p of candidates) {
    try { return await listenOn(p); } catch (err) { if (err.code !== 'EADDRINUSE') throw err; }
  }
  throw new Error('no free port');
}

function findBrowser() {
  const env = process.env;
  // Absolute roots first: env vars can be absent depending on how we were started.
  const roots = [
    'C:\\Program Files',
    'C:\\Program Files (x86)',
    env.ProgramW6432,
    env.PROGRAMFILES,
    env['PROGRAMFILES(X86)'],
  ].filter(Boolean);
  const relative = [
    '\\Google\\Chrome\\Application\\chrome.exe',
    '\\Microsoft\\Edge\\Application\\msedge.exe',
    '\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    '\\Chromium\\Application\\chrome.exe',
  ];
  for (const root of roots) {
    for (const rel of relative) {
      const candidate = root + rel;
      if (existsSync(candidate)) return candidate;
    }
  }
  if (env.LOCALAPPDATA) {
    for (const rel of relative) {
      const candidate = env.LOCALAPPDATA + rel;
      if (existsSync(candidate)) return candidate;
    }
  }
  // Last resort: whatever is on PATH.
  for (const exe of ['msedge.exe', 'chrome.exe']) {
    const found = spawnSync('where', [exe], { encoding: 'utf8', windowsHide: true });
    const line = (found.stdout || '').split(/\r?\n/).find((l) => l.trim().toLowerCase().endsWith(exe));
    if (line && existsSync(line.trim())) return line.trim();
  }
  return '';
}

const port = await findPort().catch((err) => { log('FATAL ' + err.message); process.exit(1); });
const url = 'http://' + host + ':' + port + '/';
log('started ' + url + ' from ' + root);
ensureControllerDefault();

if (!noOpen) {
  const browser = findBrowser();
  try {
    if (browser) {
      spawn(browser, ['--new-window', url], { detached: true, stdio: 'ignore' }).unref();
      log('opened ' + browser);
    } else {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      log('no Chrome/Edge found - opened the default browser (MIDI needs Chrome or Edge)');
    }
  } catch (err) {
    log('browser launch failed: ' + err.message);
  }
}

setInterval(() => {
  if (Date.now() - bootedAt < START_GRACE_MS) return;
  if (Date.now() - lastContact > IDLE_EXIT_MS) {
    log('no page contact for ' + IDLE_EXIT_MS + 'ms - shutting down');
    server.close();
    process.exit(0);
  }
}, 5000).unref();

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { log('stopped by signal'); process.exit(0); });
// Converted videos live in the temp folder; they leave with the app.
process.on('exit', wipeMedia);

// ---------------------------------------------------------------------------
// Formats the browser cannot decode (WMA, APE, WV, AMR, AC3, DTS, MP2) are
// converted here with the bundled ffmpeg, then decoded by the page as WAV.
// ---------------------------------------------------------------------------
const MAX_UPLOAD = 1024 * 1024 * 1024;   // 1 GB, streamed straight to disk
const MAX_WAV = 400 * 1024 * 1024;       // a decoded deck buffer lives in memory
const CONVERT_TIMEOUT_MS = 180000;
const VIDEO_TIMEOUT_MS = 900000;

const ffmpegPath = (() => {
  const local = join(root, 'runtime', 'ffmpeg.exe');
  return existsSync(local) ? local : 'ffmpeg';
})();

function readBody(req, limit) {
  return new Promise((ok, bad) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        bad(Object.assign(new Error('file too large'), { code: 'ETOOLARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', bad);
  });
}

// The browser cannot open Matroska, AVI, WMV, FLV, MPEG-TS and friends, so a
// dropped video is remuxed into MP4 here (stream copy when the codecs already
// fit, a full H.264 encode when they do not). The result is served from /media
// with range support, so the deck can seek and scratch inside it.
const mediaFiles = new Map();
let mediaDir = '';

async function mediaDirPath() {
  if (!mediaDir) mediaDir = await mkdtemp(join(tmpdir(), 'tdj-media-'));
  return mediaDir;
}

function wipeMedia() {
  if (!mediaDir) return;
  try {
    rmSync(mediaDir, { recursive: true, force: true });
  } catch (err) {}
  mediaDir = '';
  mediaFiles.clear();
}

function saveBody(req, file, limit) {
  return new Promise((ok, bad) => {
    const ws = createWriteStream(file);
    let total = 0;
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      ws.destroy();
      req.destroy();
      bad(err);
    };
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) fail(Object.assign(new Error('file too large'), { code: 'ETOOLARGE' }));
    });
    req.on('error', fail);
    ws.on('error', fail);
    ws.on('finish', () => {
      if (!done) {
        done = true;
        ok(total);
      }
    });
    req.pipe(ws);
  });
}

function runFfmpeg(args, timeoutMs) {
  return new Promise((ok) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4000) stderr += chunk.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      ok({ code: -2, stderr: err.message });
    });
    child.on('close', (val) => {
      clearTimeout(timer);
      ok({ code: val, stderr });
    });
  });
}

async function handleConvert(req, res, url) {
  if (req.method !== 'POST' || req.headers['x-tdj-convert'] !== '1') {
    res.writeHead(403, { 'content-type': 'text/plain' }).end('forbidden');
    return;
  }
  const raw = String(url.searchParams.get('name') || 'input');
  const safe = raw.replace(/[^a-z0-9._-]+/gi, '_').slice(-80) || 'input';
  const ext = (safe.match(/\.[a-z0-9]+$/i) || ['.bin'])[0];

  let dir = '';
  try {
    dir = await mkdtemp(join(tmpdir(), 'tdj-'));
    const src = join(dir, 'in' + ext);
    const dst = join(dir, 'out.wav');
    const body = await saveBody(req, src, MAX_UPLOAD);

    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', src,
      '-vn', '-map_metadata', '-1',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', '-f', 'wav',
      dst,
    ];
    const { code, stderr } = await runFfmpeg(args, CONVERT_TIMEOUT_MS);

    if (code === -2) {
      res.writeHead(503, { 'content-type': 'text/plain' }).end('converter missing: runtime\\ffmpeg.exe');
      log('convert: ffmpeg not available');
      return;
    }
    if (code !== 0) {
      res.writeHead(422, { 'content-type': 'text/plain' }).end('convert failed: ' + stderr.slice(-700));
      log('convert failed for ' + safe + ': ' + stderr.slice(-300));
      return;
    }

    const wav = await readFile(dst);
    if (wav.length > MAX_WAV) {
      res.writeHead(413, { 'content-type': 'text/plain' }).end('that track is too long for a deck - about 20 minutes is the limit');
      log('convert: wav too big (' + wav.length + ' bytes) for ' + safe);
      return;
    }
    res.writeHead(200, {
      'content-type': 'audio/wav',
      'cache-control': 'no-store',
      'content-length': wav.length,
    });
    res.end(wav);
    log('converted ' + safe + ' ' + body + ' -> ' + wav.length + ' bytes');
  } catch (err) {
    const status = err.code === 'ETOOLARGE' ? 413 : 500;
    res.writeHead(status, { 'content-type': 'text/plain' }).end('convert error: ' + err.message);
    log('convert error: ' + err.message);
  } finally {
    if (dir) rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function handleVideo(req, res, url) {
  if (req.method !== 'POST' || req.headers['x-tdj-convert'] !== '1') {
    res.writeHead(403, { 'content-type': 'text/plain' }).end('forbidden');
    return;
  }
  const raw = String(url.searchParams.get('name') || 'input.mp4');
  const safe = raw.replace(/[^a-z0-9._-]+/gi, '_').slice(-80) || 'input.mp4';
  const ext = (safe.match(/\.[a-z0-9]+$/i) || ['.bin'])[0];
  const started = Date.now();
  let dir = '';
  try {
    dir = await mkdtemp(join(tmpdir(), 'tdj-video-'));
    const src = join(dir, 'in' + ext);
    const dst = join(dir, 'out.mp4');
    const total = await saveBody(req, src, MAX_UPLOAD);

    // Copy the picture when the codec already fits an MP4 that Chrome decodes.
    // DivX/XviD, WMV, MPEG-2 and FLV would mux happily but play nowhere, so they
    // are re-encoded instead of being copied into a broken-but-valid file.
    const probe = /Video:\s*([a-z0-9_]+)/i.exec((await runFfmpeg(['-hide_banner', '-i', src], 20000)).stderr);
    const codec = probe ? probe[1].toLowerCase() : '';

    const remux = [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', src,
      '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
      '-movflags', '+faststart', '-f', 'mp4', dst,
    ];
    const transcode = [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', src,
      '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
      '-vf', 'scale=-2:720',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000',
      '-movflags', '+faststart', '-f', 'mp4', dst,
    ];

    const copyable = ['h264', 'vp9', 'av1'].includes(codec);
    let run = copyable ? await runFfmpeg(remux, VIDEO_TIMEOUT_MS) : { code: -1, stderr: 'codec ' + codec };
    let mode = copyable ? 'copy' : 'transcode';
    if (run.code !== 0 || mode === 'transcode') {
      run = await runFfmpeg(transcode, VIDEO_TIMEOUT_MS);
      if (copyable) mode = 'transcode(' + codec + ' remux failed)';
    }
    if (run.code === -2) {
      res.writeHead(503, { 'content-type': 'text/plain' }).end('converter missing: runtime\\ffmpeg.exe');
      log('video: ffmpeg not available');
      return;
    }
    if (run.code !== 0) {
      res.writeHead(422, { 'content-type': 'text/plain' }).end('could not convert this video: ' + run.stderr.slice(-700));
      log('video failed for ' + safe + ': ' + run.stderr.slice(-300));
      return;
    }
    const info = await stat(dst);
    if (!info.size) throw new Error('empty output');

    const id = randomUUID().replace(/-/g, '').slice(0, 16) + '.mp4';
    const dirPath = await mediaDirPath();
    await rename(dst, join(dirPath, id));
    mediaFiles.set(id, join(dirPath, id));
    lastContact = Date.now();
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(
      JSON.stringify({ url: '/converted/' + id, bytes: info.size, mode, ms: Date.now() - started })
    );
    log('video ' + safe + ' ' + total + ' -> ' + info.size + ' bytes (' + mode + ', ' + (Date.now() - started) + 'ms)');
  } catch (err) {
    const status = err.code === 'ETOOLARGE' ? 413 : 500;
    res.writeHead(status, { 'content-type': 'text/plain' }).end('video error: ' + err.message);
    log('video error: ' + err.message);
  } finally {
    if (dir) rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Range support matters: the deck seeks and scratches, and a 1 GB source must
// never be pulled into memory to do it.
async function handleMedia(req, res, url) {
  const id = url.pathname.slice('/converted/'.length);
  if (!/^[a-f0-9]{16}\.mp4$/.test(id)) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    return;
  }
  const file = mediaFiles.get(id);
  const info = file ? await stat(file).catch(() => null) : null;
  if (!info) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    return;
  }
  lastContact = Date.now();
  const head = req.method === 'HEAD';
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
  if (m && (m[1] !== '' || m[2] !== '')) {
    let start = m[1] === '' ? null : Number(m[1]);
    let end = m[2] === '' ? null : Number(m[2]);
    if (start === null) {
      start = Math.max(0, info.size - end);
      end = info.size - 1;
    } else if (end === null || end >= info.size) {
      end = info.size - 1;
    }
    if (start > end || start >= info.size) {
      res.writeHead(416, { 'content-range': 'bytes */' + info.size }).end();
      return;
    }
    res.writeHead(206, {
      'content-type': 'video/mp4',
      'accept-ranges': 'bytes',
      'content-range': 'bytes ' + start + '-' + end + '/' + info.size,
      'content-length': end - start + 1,
      'cache-control': 'no-store',
    });
    if (head) {
      res.end();
      return;
    }
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    'content-type': 'video/mp4',
    'accept-ranges': 'bytes',
    'content-length': info.size,
    'cache-control': 'no-store',
  });
  if (head) {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}

async function handleLog(req, res) {
  if (req.method !== 'POST' || req.headers['x-tdj-convert'] !== '1') {
    res.writeHead(403, { 'content-type': 'text/plain' }).end('forbidden');
    return;
  }
  try {
    const body = await readBody(req, 64 * 1024);
    const line = body.toString('utf8').replace(/\r?\n/g, ' | ').slice(0, 8000);
    if (line.trim()) log('page: ' + line);
  } catch (err) {
    log('page log failed: ' + err.message);
  }
  res.writeHead(204).end();
}
