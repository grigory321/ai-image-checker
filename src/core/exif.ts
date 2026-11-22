import { latin1, utf8 } from './bytes';

export interface ExifInfo {
  make?: string;
  model?: string;
  software?: string;
  imageDescription?: string;
  artist?: string;
  userComment?: string;
  dateTimeOriginal?: string;
  lensModel?: string;
  hasExposure: boolean;
}

function decodeUserComment(d: Uint8Array): string {
  if (d.length < 8) return '';
  const code = latin1(d, 0, 8);
  const body = d.subarray(8);
  if (code.startsWith('UNICODE')) {
    const be = new TextDecoder('utf-16be').decode(body);
    const le = new TextDecoder('utf-16le').decode(body);
    const score = (s: string) => [...s.slice(0, 200)].filter((ch) => ch >= ' ' && ch <= '~').length;
    return score(be) >= score(le) ? be : le;
  }
  return utf8(body).replace(/\0+$/, '');
}

export function parseExif(t: Uint8Array): ExifInfo | undefined {
  if (t.length < 8) return undefined;
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return undefined;
  const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const u16 = (o: number) => dv.getUint16(o, le);
  const u32 = (o: number) => dv.getUint32(o, le);
  const info: ExifInfo = { hasExposure: false };
  const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

  const readIfd = (off: number, depth: number) => {
    if (depth > 2 || off + 2 > t.length) return;
    const n = u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      if (e + 12 > t.length) return;
      const tag = u16(e);
      const type = u16(e + 2);
      const count = u32(e + 4);
      const bytes = (SIZE[type] ?? 1) * count;
      const vo = bytes <= 4 ? e + 8 : u32(e + 8);
      if (vo + bytes > t.length) continue;
      const raw = t.subarray(vo, vo + bytes);
      const str = () => utf8(raw).replace(/\0.*$/s, '').trim();
      switch (tag) {
        case 0x010e:
          info.imageDescription = str();
          break;
        case 0x010f:
          info.make = str();
          break;
        case 0x0110:
          info.model = str();
          break;
        case 0x0131:
          info.software = str();
          break;
        case 0x013b:
          info.artist = str();
          break;
        case 0x9003:
          info.dateTimeOriginal = str();
          break;
        case 0xa434:
          info.lensModel = str();
          break;
        case 0x9286:
          info.userComment = decodeUserComment(raw);
          break;
        case 0x829a:
        case 0x829d:
        case 0x8827:
          info.hasExposure = true;
          break;
        case 0x8769:
          readIfd(u32(e + 8), depth + 1);
          break;
      }
    }
  };
  try {
    readIfd(u32(4), 0);
  } catch {}
  return info;
}
