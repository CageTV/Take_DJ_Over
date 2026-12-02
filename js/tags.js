/* Song tags and cover art, read straight from the file: ID3v2/ID3v1 (mp3),
   MP4/M4A atoms, FLAC Vorbis comments + PICTURE, and ASF/WMA. Only the bytes
   that hold the tags are read, never the whole song.
   DJ.readTags(file) -> { title, artist, album, genre, year, picture: Blob|null } */
(function (root) {
  'use strict';
  const DJ = root.DJ || (root.DJ = {});

  const readBytes = async (file, start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer());
  const latin1 = (b, s, e) => {
    let out = '';
    for (let i = s; i < e; i++) out += String.fromCharCode(b[i]);
    return out;
  };
  const utf8 = (b, s, e) => new TextDecoder('utf-8').decode(b.subarray(s, e));
  const utf16 = (b, s, e, le) => {
    let out = '';
    for (let i = s; i + 1 < e; i += 2) {
      const c = le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
      if (c === 0) break;
      out += String.fromCharCode(c);
    }
    return out;
  };
  const clean = (s) => (s == null ? '' : String(s).replace(/\0/g, '').trim());
  const empty = () => ({ title: '', artist: '', album: '', genre: '', year: '', picture: null });

  /* --------------------------------------------------------------- ID3v2 */
  function id3Text(b, s, e) {
    const enc = b[s];
    s++;
    if (enc === 0) return clean(latin1(b, s, e));
    if (enc === 3) return clean(utf8(b, s, e));
    if (enc === 1) {
      // UTF-16 with BOM
      const le = b[s] === 0xff && b[s + 1] === 0xfe;
      const bom = (b[s] === 0xff && b[s + 1] === 0xfe) || (b[s] === 0xfe && b[s + 1] === 0xff);
      return clean(utf16(b, bom ? s + 2 : s, e, bom ? le : true));
    }
    if (enc === 2) return clean(utf16(b, s, e, false));
    return '';
  }
  const synchsafe = (b, i) => ((b[i] & 0x7f) << 21) | ((b[i + 1] & 0x7f) << 14) | ((b[i + 2] & 0x7f) << 7) | (b[i + 3] & 0x7f);
  const u32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + ((b[i + 3] << 24) >>> 0);

  function skipString(b, i, enc, e) {
    if (enc === 1 || enc === 2) {
      while (i + 1 < e && !(b[i] === 0 && b[i + 1] === 0)) i += 2;
      return i + 2;
    }
    while (i < e && b[i] !== 0) i++;
    return i + 1;
  }

  function genreName(g) {
    const m = /^\((\d+)\)/.exec(g) || /^(\d+)$/.exec(g);
    const list = ['Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal', 'New Age',
      'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal',
      'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance', 'Classical',
      'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise', 'AlternRock', 'Bass', 'Soul', 'Punk', 'Space',
      'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic',
      'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk',
      'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychadelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal',
      'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock'];
    if (m && list[Number(m[1])]) return list[Number(m[1])];
    return g;
  }

  async function readId3(file) {
    const head = await readBytes(file, 0, 10);
    if (latin1(head, 0, 3) !== 'ID3') return null;
    const ver = head[3];
    const flags = head[5];
    const size = synchsafe(head, 6);
    const b = await readBytes(file, 10, 10 + Math.min(size, 16 * 1024 * 1024));
    const out = empty();
    let i = 0;
    if (flags & 0x40) i += ver === 4 ? synchsafe(b, 0) : u32(b, 0) + 4; // extended header
    const short = ver === 2;
    while (i + (short ? 6 : 10) <= b.length) {
      const id = latin1(b, i, i + (short ? 3 : 4));
      if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
      let fsize;
      if (short) fsize = (b[i + 3] << 16) | (b[i + 4] << 8) | b[i + 5];
      else fsize = ver === 4 ? synchsafe(b, i + 4) : u32(b, i + 4);
      const s = i + (short ? 6 : 10);
      const e = Math.min(b.length, s + fsize);
      if (fsize <= 0) break;
      switch (id) {
        case 'TIT2': case 'TT2': out.title = id3Text(b, s, e); break;
        case 'TPE1': case 'TP1': out.artist = id3Text(b, s, e); break;
        case 'TALB': case 'TAL': out.album = id3Text(b, s, e); break;
        case 'TCON': case 'TCO': out.genre = genreName(id3Text(b, s, e)); break;
        case 'TYER': case 'TDRC': case 'TYE': if (!out.year) out.year = id3Text(b, s, e).slice(0, 4); break;
        case 'APIC': {
          if (out.picture) break;
          const enc = b[s];
          let p = s + 1;
          const mimeEnd = skipString(b, p, 0, e);
          const mime = latin1(b, p, mimeEnd - 1) || 'image/jpeg';
          p = mimeEnd + 1; // picture type byte
          p = skipString(b, p, enc, e);
          if (p < e) out.picture = new Blob([b.slice(p, e)], { type: mime.includes('/') ? mime : 'image/' + mime.toLowerCase() });
          break;
        }
        case 'PIC': {
          if (out.picture) break;
          const enc = b[s];
          const fmt = latin1(b, s + 1, s + 4).toLowerCase();
          let p = skipString(b, s + 5, enc, e);
          if (p < e) out.picture = new Blob([b.slice(p, e)], { type: fmt === 'png' ? 'image/png' : 'image/jpeg' });
          break;
        }
        default:
      }
      i = e;
    }
    return out;
  }

  async function readId3v1(file) {
    if (file.size < 128) return null;
    const b = await readBytes(file, file.size - 128, file.size);
    if (latin1(b, 0, 3) !== 'TAG') return null;
    const out = empty();
    out.title = clean(latin1(b, 3, 33));
    out.artist = clean(latin1(b, 33, 63));
    out.album = clean(latin1(b, 63, 93));
    out.year = clean(latin1(b, 93, 97));
    out.genre = b[127] < 255 ? genreName(String(b[127])) : '';
    return out;
  }

  /* ----------------------------------------------------------------- MP4 */
  async function readMp4(file) {
    const head = await readBytes(file, 0, 12);
    if (latin1(head, 4, 8) !== 'ftyp') return null;
    // walk top-level atoms to find moov (it can sit at the end)
    let pos = 0;
    let moov = null;
    while (pos + 8 <= file.size) {
      const h = await readBytes(file, pos, pos + 16);
      let size = u32(h, 0);
      const type = latin1(h, 4, 8);
      if (size === 1) size = u32(h, 8) * 4294967296 + u32(h, 12);
      else if (size === 0) size = file.size - pos;
      if (size < 8) break;
      if (type === 'moov') {
        moov = await readBytes(file, pos, pos + Math.min(size, 32 * 1024 * 1024));
        break;
      }
      pos += size;
    }
    if (!moov) return null;
    const out = empty();
    const walk = (s, e, path) => {
      let i = s;
      while (i + 8 <= e) {
        const size = u32(moov, i);
        const type = latin1(moov, i + 4, i + 8);
        if (size < 8 || i + size > e) break;
        const body = i + 8;
        if (type === 'moov' || type === 'udta' || type === 'ilst') walk(body, i + size, path.concat(type));
        else if (type === 'meta') walk(body + 4, i + size, path.concat(type));
        else if (path[path.length - 1] === 'ilst') {
          // item atom holding a 'data' atom
          let j = body;
          while (j + 16 <= i + size) {
            const ds = u32(moov, j);
            if (latin1(moov, j + 4, j + 8) === 'data' && ds >= 16) {
              const kind = u32(moov, j + 8) & 0xffffff;
              const vs = j + 16;
              const ve = j + ds;
              const key = type.charCodeAt(0) === 0xa9 ? '©' + type.slice(1) : type;
              if (key === 'covr') {
                if (!out.picture) out.picture = new Blob([moov.slice(vs, ve)], { type: kind === 14 ? 'image/png' : 'image/jpeg' });
              } else if (key === 'gnre' && ve - vs >= 2) {
                out.genre = out.genre || genreName(String(((moov[vs] << 8) | moov[vs + 1]) - 1));
              } else {
                const text = clean(utf8(moov, vs, ve));
                if (key === '©nam') out.title = text;
                else if (key === '©ART' || (key === 'aART' && !out.artist)) out.artist = out.artist || text;
                else if (key === '©alb') out.album = text;
                else if (key === '©gen') out.genre = text;
                else if (key === '©day') out.year = text.slice(0, 4);
              }
            }
            if (ds < 8) break;
            j += ds;
          }
        }
        i += size;
      }
    };
    walk(0, moov.length, []);
    return out;
  }

  /* ---------------------------------------------------------------- FLAC */
  function vorbisComments(b, s, e, out) {
    let i = s;
    const vlen = u32le(b, i);
    i += 4 + vlen;
    const n = u32le(b, i);
    i += 4;
    for (let k = 0; k < n && i + 4 <= e; k++) {
      const len = u32le(b, i);
      i += 4;
      const kv = utf8(b, i, i + len);
      i += len;
      const eq = kv.indexOf('=');
      if (eq < 0) continue;
      const key = kv.slice(0, eq).toUpperCase();
      const val = clean(kv.slice(eq + 1));
      if (key === 'TITLE') out.title = val;
      else if (key === 'ARTIST' && !out.artist) out.artist = val;
      else if (key === 'ALBUM') out.album = val;
      else if (key === 'GENRE') out.genre = val;
      else if (key === 'DATE' || key === 'YEAR') out.year = val.slice(0, 4);
    }
  }

  function flacPicture(b, s) {
    let i = s + 4; // picture type
    const mlen = u32(b, i);
    i += 4;
    const mime = latin1(b, i, i + mlen);
    i += mlen;
    const dlen = u32(b, i);
    i += 4 + dlen + 16; // description, width, height, depth, colours
    const plen = u32(b, i);
    i += 4;
    return new Blob([b.slice(i, i + plen)], { type: mime || 'image/jpeg' });
  }

  async function readFlac(file) {
    const head = await readBytes(file, 0, 4);
    if (latin1(head, 0, 4) !== 'fLaC') return null;
    const out = empty();
    let pos = 4;
    for (let guard = 0; guard < 64; guard++) {
      const h = await readBytes(file, pos, pos + 4);
      if (h.length < 4) break;
      const last = (h[0] & 0x80) !== 0;
      const type = h[0] & 0x7f;
      const len = (h[1] << 16) | (h[2] << 8) | h[3];
      if (type === 4 || (type === 6 && !out.picture)) {
        const b = await readBytes(file, pos + 4, pos + 4 + len);
        if (type === 4) vorbisComments(b, 0, b.length, out);
        else out.picture = flacPicture(b, 0);
      }
      pos += 4 + len;
      if (last) break;
    }
    return out;
  }

  /* ---------------------------------------------------------------- WMA */
  const guid = (b, i) => {
    const h = (n) => n.toString(16).padStart(2, '0');
    return [
      h(b[i + 3]) + h(b[i + 2]) + h(b[i + 1]) + h(b[i]),
      h(b[i + 5]) + h(b[i + 4]),
      h(b[i + 7]) + h(b[i + 6]),
      h(b[i + 8]) + h(b[i + 9]),
      h(b[i + 10]) + h(b[i + 11]) + h(b[i + 12]) + h(b[i + 13]) + h(b[i + 14]) + h(b[i + 15]),
    ].join('-').toUpperCase();
  };
  const ASF_HEADER = '75B22630-668E-11CF-A6D9-00AA0062CE6C';
  const ASF_CONTENT = '75B22633-668E-11CF-A6D9-00AA0062CE6C';
  const ASF_EXT = 'D2D0A440-E307-11D2-97F0-00A0C95EA850';

  async function readAsf(file) {
    const head = await readBytes(file, 0, 30);
    if (head.length < 30 || guid(head, 0) !== ASF_HEADER) return null;
    const hsize = u32le(head, 16) + u32le(head, 20) * 4294967296;
    const b = await readBytes(file, 0, Math.min(hsize, 32 * 1024 * 1024));
    const count = u32le(b, 24);
    const out = empty();
    let i = 30;
    for (let k = 0; k < count && i + 24 <= b.length; k++) {
      const g = guid(b, i);
      const size = u32le(b, i + 16) + u32le(b, i + 20) * 4294967296;
      const body = i + 24;
      if (g === ASF_CONTENT) {
        const lens = [0, 1, 2, 3, 4].map((n) => b[body + n * 2] | (b[body + n * 2 + 1] << 8));
        let p = body + 10;
        out.title = clean(utf16(b, p, p + lens[0], true));
        p += lens[0];
        out.artist = clean(utf16(b, p, p + lens[1], true));
      } else if (g === ASF_EXT) {
        const n = b[body] | (b[body + 1] << 8);
        let p = body + 2;
        for (let d = 0; d < n && p < i + size; d++) {
          const nlen = b[p] | (b[p + 1] << 8);
          const name = utf16(b, p + 2, p + 2 + nlen, true);
          p += 2 + nlen;
          const vtype = b[p] | (b[p + 1] << 8);
          const vlen = b[p + 2] | (b[p + 3] << 8);
          const vs = p + 4;
          const ve = vs + vlen;
          if (vtype === 0) {
            const val = clean(utf16(b, vs, ve, true));
            if (name === 'WM/AlbumTitle') out.album = val;
            else if (name === 'WM/Genre') out.genre = val;
            else if (name === 'WM/Year') out.year = val.slice(0, 4);
            else if (name === 'WM/AlbumArtist' && !out.artist) out.artist = val;
          } else if (vtype === 1 && name === 'WM/Picture' && !out.picture) {
            // type byte, data length, mime (utf16z), description (utf16z), data
            let q = vs + 1;
            const dlen = u32le(b, q);
            q += 4;
            let me = q;
            while (me + 1 < ve && !(b[me] === 0 && b[me + 1] === 0)) me += 2;
            const mime = utf16(b, q, me, true);
            q = me + 2;
            while (q + 1 < ve && !(b[q] === 0 && b[q + 1] === 0)) q += 2;
            q += 2;
            out.picture = new Blob([b.slice(q, Math.min(ve, q + dlen))], { type: mime || 'image/jpeg' });
          }
          p = ve;
        }
      }
      if (size < 24) break;
      i += size;
    }
    return out;
  }

  DJ.readTags = async function readTags(file) {
    try {
      const r =
        (await readId3(file)) || (await readMp4(file)) || (await readFlac(file)) || (await readAsf(file)) || empty();
      if (!r.title || !r.artist) {
        const v1 = await readId3v1(file);
        if (v1) {
          r.title = r.title || v1.title;
          r.artist = r.artist || v1.artist;
          r.album = r.album || v1.album;
          r.year = r.year || v1.year;
          r.genre = r.genre || v1.genre;
        }
      }
      return r;
    } catch (err) {
      return empty();
    }
  };

  // A small square thumbnail as a data: URL (about 4-8 KB), so a library of
  // thousands of songs can keep its covers between sessions.
  DJ.thumbFromBlob = async function thumbFromBlob(blob, size) {
    if (!blob || typeof createImageBitmap !== 'function') return '';
    size = size || 96;
    try {
      const bmp = await createImageBitmap(blob);
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      const s = Math.min(bmp.width, bmp.height);
      g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
      if (bmp.close) bmp.close();
      return c.toDataURL('image/jpeg', 0.82);
    } catch (err) {
      return '';
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
