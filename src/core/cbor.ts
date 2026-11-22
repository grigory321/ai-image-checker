export type Cbor = null | boolean | number | string | Uint8Array | Cbor[] | { [k: string]: Cbor };

export function decodeCbor(buf: Uint8Array): Cbor {
  let o = 0;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const td = new TextDecoder();

  const arg = (ai: number): number => {
    if (ai < 24) return ai;
    if (ai === 24) return buf[o++];
    if (ai === 25) {
      o += 2;
      return dv.getUint16(o - 2);
    }
    if (ai === 26) {
      o += 4;
      return dv.getUint32(o - 4);
    }
    if (ai === 27) {
      o += 8;
      return Number(dv.getBigUint64(o - 8));
    }
    if (ai === 31) return -1;
    throw new Error('cbor: bad additional info');
  };

  const item = (depth: number): Cbor => {
    if (depth > 64 || o >= buf.length) throw new Error('cbor: overflow');
    const ib = buf[o++];
    const major = ib >> 5;
    const ai = ib & 31;
    if (major === 7) {
      if (ai === 20) return false;
      if (ai === 21) return true;
      if (ai === 22 || ai === 23) return null;
      if (ai === 25) {
        const h = dv.getUint16(o);
        o += 2;
        const e = (h >> 10) & 31;
        const f = h & 1023;
        const v =
          e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (f + 1024) * 2 ** (e - 25);
        return h & 0x8000 ? -v : v;
      }
      if (ai === 26) {
        o += 4;
        return dv.getFloat32(o - 4);
      }
      if (ai === 27) {
        o += 8;
        return dv.getFloat64(o - 8);
      }
      if (ai === 24) o++;
      return null;
    }
    const n = arg(ai);
    switch (major) {
      case 0:
        return n;
      case 1:
        return -1 - n;
      case 2:
      case 3: {
        let bytes: Uint8Array;
        if (n < 0) {
          const parts: Uint8Array[] = [];
          while (buf[o] !== 0xff) {
            const len = arg(buf[o++] & 31);
            parts.push(buf.subarray(o, o + len));
            o += len;
          }
          o++;
          bytes = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
          let k = 0;
          for (const p of parts) {
            bytes.set(p, k);
            k += p.length;
          }
        } else {
          if (o + n > buf.length) throw new Error('cbor: truncated');
          bytes = buf.subarray(o, o + n);
          o += n;
        }
        return major === 2 ? bytes : td.decode(bytes);
      }
      case 4: {
        const arr: Cbor[] = [];
        if (n < 0) {
          while (buf[o] !== 0xff) arr.push(item(depth + 1));
          o++;
        } else for (let i = 0; i < n; i++) arr.push(item(depth + 1));
        return arr;
      }
      case 5: {
        const obj: { [k: string]: Cbor } = {};
        const put = () => {
          const k = item(depth + 1);
          obj[typeof k === 'string' ? k : String(k)] = item(depth + 1);
        };
        if (n < 0) {
          while (buf[o] !== 0xff) put();
          o++;
        } else for (let i = 0; i < n; i++) put();
        return obj;
      }
      default:
        return item(depth + 1);
    }
  };
  return item(0);
}
