import {
  ascii4,
  concat,
  indexOf,
  inflate,
  latin1,
  startsWith,
  u16be,
  u32be,
  u32le,
  utf8,
} from './bytes';
import type { TextEntry } from './types';

export interface Container {
  format: 'png' | 'jpeg' | 'webp' | 'gif' | 'avif' | 'heic' | 'unknown';
  width?: number;
  height?: number;
  texts: TextEntry[];
  xmp: string[];

  exif?: Uint8Array;

  jumbf: Uint8Array[];

  jpegQuality?: number;

  webpLossless?: boolean;
}

export function isLossless(c: Container): boolean {
  return c.format === 'png' || (c.format === 'webp' && c.webpLossless === true);
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function parsePng(b: Uint8Array, c: Container): Promise<void> {
  let o = 8;
  while (o + 12 <= b.length) {
    const len = u32be(b, o);
    const type = ascii4(b, o + 4);
    const d = b.subarray(o + 8, Math.min(b.length, o + 8 + len));
    o += 12 + len;
    try {
      if (type === 'IHDR') {
        c.width = u32be(d, 0);
        c.height = u32be(d, 4);
      } else if (type === 'tEXt') {
        const z = d.indexOf(0);
        if (z > 0)
          c.texts.push({ source: 'PNG tEXt', key: latin1(d, 0, z), value: latin1(d, z + 1) });
      } else if (type === 'zTXt') {
        const z = d.indexOf(0);
        if (z > 0) {
          const v = await inflate(d.subarray(z + 2), 'deflate');
          c.texts.push({ source: 'PNG zTXt', key: latin1(d, 0, z), value: latin1(v) });
        }
      } else if (type === 'iTXt') {
        const z = d.indexOf(0);
        if (z > 0) {
          const key = latin1(d, 0, z);
          const compressed = d[z + 1] === 1;
          const z2 = d.indexOf(0, z + 3);
          const z3 = d.indexOf(0, z2 + 1);
          let body = d.subarray(z3 + 1);
          if (compressed) body = await inflate(body, 'deflate');
          const value = utf8(body);
          if (key === 'XML:com.adobe.xmp') c.xmp.push(value);
          else c.texts.push({ source: 'PNG iTXt', key, value });
        }
      } else if (type === 'eXIf') {
        c.exif = d;
      } else if (type === 'caBX') {
        c.jumbf.push(d);
      } else if (type === 'IEND') {
        break;
      }
    } catch {}
  }
}

function parseJpeg(b: Uint8Array, c: Container): void {
  const app11 = new Map<number, { seq: number; data: Uint8Array }[]>();
  let o = 2;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) {
      o++;
      continue;
    }
    const m = b[o + 1];
    if (m === 0xff) {
      o++;
      continue;
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      o += 2;
      continue;
    }
    if (m === 0xd9 || m === 0xda) break;
    const len = u16be(b, o + 2);
    const d = b.subarray(o + 4, o + 2 + len);
    o += 2 + len;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      c.height = u16be(d, 1);
      c.width = u16be(d, 3);
    } else if (m === 0xe1 && startsWith(d, 'Exif\0\0')) {
      c.exif = d.subarray(6);
    } else if (m === 0xe1 && startsWith(d, 'http://ns.adobe.com/xap/1.0/\0')) {
      c.xmp.push(utf8(d.subarray(29)));
    } else if (m === 0xeb && startsWith(d, 'JP') && d.length > 16) {
      const inst = u16be(d, 2);
      const seq = u32be(d, 4);
      const list = app11.get(inst) ?? [];
      list.push({ seq, data: d.subarray(8) });
      app11.set(inst, list);
    } else if (m === 0xfe) {
      c.texts.push({ source: 'JPEG COM', key: 'Comment', value: utf8(d) });
    } else if (m === 0xdb) {
      let q = 0;
      while (q + 65 <= d.length) {
        const precision = d[q] >> 4;
        const id = d[q] & 15;
        const size = precision ? 128 : 64;
        if (q + 1 + size > d.length) break;
        if (id === 0 && c.jpegQuality === undefined) {
          let sum = 0;
          for (let i = 0; i < 64; i++) sum += precision ? u16be(d, q + 1 + i * 2) : d[q + 1 + i];

          const scale = (sum * 100) / 3688;
          c.jpegQuality = Math.max(
            1,
            Math.min(100, Math.round(scale <= 100 ? (200 - scale) / 2 : 5000 / scale)),
          );
        }
        q += 1 + size;
      }
    }
  }
  for (const list of app11.values()) {
    list.sort((a, b2) => a.seq - b2.seq);

    const hdr = u32be(list[0].data, 0) === 1 ? 16 : 8;
    c.jumbf.push(concat(list.map((p, i) => (i === 0 ? p.data : p.data.subarray(hdr)))));
  }
}

function parseWebp(b: Uint8Array, c: Container): void {
  let o = 12;
  while (o + 8 <= b.length) {
    const type = ascii4(b, o);
    const len = u32le(b, o + 4);
    const d = b.subarray(o + 8, Math.min(b.length, o + 8 + len));
    o += 8 + len + (len & 1);
    if (type === 'EXIF') c.exif = startsWith(d, 'Exif\0\0') ? d.subarray(6) : d;
    else if (type === 'XMP ') c.xmp.push(utf8(d));
    else if (type === 'C2PA') c.jumbf.push(d);
    else if (type === 'VP8L') c.webpLossless = true;
    else if (type === 'VP8 ') c.webpLossless = false;
    else if (type === 'VP8X' && d.length >= 10) {
      c.width = 1 + (d[4] | (d[5] << 8) | (d[6] << 16));
      c.height = 1 + (d[7] | (d[8] << 8) | (d[9] << 16));
    }
  }
}

function fallbackScan(b: Uint8Array, c: Container): void {
  if (c.xmp.length === 0) {
    const s = indexOf(b, '<x:xmpmeta');
    if (s >= 0) {
      const e = indexOf(b, '</x:xmpmeta>', s);
      if (e > s) c.xmp.push(utf8(b.subarray(s, e + 12)));
    }
  }
  if (c.jumbf.length === 0) {
    let from = 4;
    for (;;) {
      const p = indexOf(b, 'jumb', from);
      if (p < 0) break;
      from = p + 4;
      if (ascii4(b, p + 8) !== 'jumd') continue;
      const len = u32be(b, p - 4);
      if (len < 16 || p - 4 + len > b.length) continue;
      c.jumbf.push(b.subarray(p - 4, p - 4 + len));
      from = p - 4 + len;
    }
  }
}

export async function parseContainer(b: Uint8Array): Promise<Container> {
  const c: Container = { format: 'unknown', texts: [], xmp: [], jumbf: [] };
  try {
    if (startsWith(b, PNG_SIG)) {
      c.format = 'png';
      await parsePng(b, c);
    } else if (startsWith(b, [0xff, 0xd8])) {
      c.format = 'jpeg';
      parseJpeg(b, c);
    } else if (startsWith(b, 'RIFF') && startsWith(b, 'WEBP', 8)) {
      c.format = 'webp';
      parseWebp(b, c);
    } else if (startsWith(b, 'GIF8')) {
      c.format = 'gif';
    } else if (startsWith(b, 'ftyp', 4)) {
      const brand = ascii4(b, 8);
      c.format = brand.startsWith('avi') ? 'avif' : 'heic';
    }
  } catch {}
  fallbackScan(b, c);
  return c;
}
