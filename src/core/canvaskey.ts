import { gaussianBlur } from './lattice';
import type { CropKey } from './canvascrop';
import type { Pixels } from './types';

export const CANVAS_SIZE = 1536;
const CLIP = 0.25;
const BLOCK = 32;
const P = 16;

const QUANT = 400;

const FLAT_ENERGY = 1;
const MIN_SIDE = 320;

export interface CanvasKey {
  id: string;
  name: string;

  provider: string;

  size: number;

  count: number;

  loo: number[];

  builtin: boolean;

  data: Int8Array;

  crop?: CropKey;

  aspect?: readonly [number, number];

  generation?: string;

  native?: readonly [number, number];

  lockSizes?: readonly (readonly [number, number])[];

  lockNativeOnly?: boolean;

  tag?: string;

  family?: string;
  refs?: 'wide' | 'tall';

  group?: string;

  nature?: string;
}

export type CanvasKeyInfo = Omit<
  CanvasKey,
  | 'data'
  | 'crop'
  | 'aspect'
  | 'generation'
  | 'native'
  | 'lockSizes'
  | 'lockNativeOnly'
  | 'tag'
  | 'family'
  | 'refs'
  | 'group'
  | 'nature'
>;

export interface CanvasParts {
  res: Int8Array;
  flat: Uint8Array;
}

export function canvasEligible(w: number, h: number): boolean {
  return Math.min(w, h) >= MIN_SIDE;
}

function resampleTable(
  src: number,
  dst: number,
): { start: Int32Array; weights: Float64Array; taps: number } {
  if (dst < src) {
    const scale = src / dst;
    const taps = Math.ceil(scale) + 1;
    const start = new Int32Array(dst);
    const weights = new Float64Array(dst * taps);
    for (let x = 0; x < dst; x++) {
      const a = x * scale;
      const b = (x + 1) * scale;
      const i0 = Math.floor(a);
      start[x] = i0;
      for (let t = 0; t < taps; t++) {
        const lo = Math.max(a, i0 + t);
        const hi = Math.min(b, i0 + t + 1);
        weights[x * taps + t] = hi > lo && i0 + t < src ? (hi - lo) / scale : 0;
      }
    }
    return { start, weights, taps };
  }

  const taps = 4;
  const start = new Int32Array(dst);
  const weights = new Float64Array(dst * taps);
  const cubic = (t: number) => {
    const u = Math.abs(t);
    return u < 1
      ? 1.5 * u * u * u - 2.5 * u * u + 1
      : u < 2
        ? -0.5 * u * u * u + 2.5 * u * u - 4 * u + 2
        : 0;
  };
  for (let x = 0; x < dst; x++) {
    const c = ((x + 0.5) * src) / dst - 0.5;
    const i0 = Math.floor(c) - 1;
    start[x] = i0;
    for (let t = 0; t < taps; t++) weights[x * taps + t] = cubic(c - (i0 + t));
  }
  return { start, weights, taps };
}

export function resizePlane(
  src: Float64Array,
  w: number,
  h: number,
  dw: number,
  dh: number,
): Float64Array {
  let cur = src;
  if (dw !== w) {
    const { start, weights, taps } = resampleTable(w, dw);
    const out = new Float64Array(dw * h);
    for (let y = 0; y < h; y++) {
      const so = y * w;
      const o = y * dw;
      for (let x = 0; x < dw; x++) {
        let s = 0;
        const i0 = start[x];
        for (let t = 0; t < taps; t++) {
          const wt = weights[x * taps + t];
          if (wt !== 0) s += wt * cur[so + Math.min(w - 1, Math.max(0, i0 + t))];
        }
        out[o + x] = s;
      }
    }
    cur = out;
  }
  if (dh !== h) {
    const { start, weights, taps } = resampleTable(h, dh);
    const out = new Float64Array(dw * dh);
    for (let y = 0; y < dh; y++) {
      const o = y * dw;
      const i0 = start[y];
      for (let t = 0; t < taps; t++) {
        const wt = weights[y * taps + t];
        if (wt === 0) continue;
        const so = Math.min(h - 1, Math.max(0, i0 + t)) * dw;
        for (let x = 0; x < dw; x++) out[o + x] += wt * cur[so + x];
      }
    }
    cur = out;
  }
  return cur;
}

export function rotatePlane(
  src: Float64Array,
  w: number,
  h: number,
  theta: number,
  fill: number,
): Float64Array {
  const out = new Float64Array(w * h);
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const wx = new Float64Array(4);
  const wy = new Float64Array(4);
  const weights = (t: number, o: Float64Array) => {
    const t2 = t * t;
    const t3 = t2 * t;
    o[0] = -0.5 * t3 + t2 - 0.5 * t;
    o[1] = 1.5 * t3 - 2.5 * t2 + 1;
    o[2] = -1.5 * t3 + 2 * t2 + 0.5 * t;
    o[3] = 0.5 * t3 - 0.5 * t2;
  };
  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    const o = y * w;
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const u = cx + c * dx - s * dy;
      const v = cy + s * dx + c * dy;
      if (u < -0.5 || v < -0.5 || u > w - 0.5 || v > h - 0.5) {
        out[o + x] = fill;
        continue;
      }
      const iu = Math.floor(u);
      const iv = Math.floor(v);
      weights(u - iu, wx);
      weights(v - iv, wy);
      let acc = 0;
      if (iu >= 1 && iv >= 1 && iu < w - 2 && iv < h - 2) {
        for (let j = 0; j < 4; j++) {
          const r = (iv - 1 + j) * w + iu - 1;
          acc +=
            wy[j] * (wx[0] * src[r] + wx[1] * src[r + 1] + wx[2] * src[r + 2] + wx[3] * src[r + 3]);
        }
      } else {
        for (let j = 0; j < 4; j++) {
          const r = Math.min(h - 1, Math.max(0, iv - 1 + j)) * w;
          let row = 0;
          for (let i = 0; i < 4; i++)
            row += wx[i] * src[r + Math.min(w - 1, Math.max(0, iu - 1 + i))];
          acc += wy[j] * row;
        }
      }
      out[o + x] = acc;
    }
  }
  return out;
}

export function rotateExpanded(
  src: Float64Array,
  w: number,
  h: number,
  theta: number,
  fill: number,
): { plane: Float64Array; w: number; h: number } {
  const c = Math.abs(Math.cos(theta));
  const s = Math.abs(Math.sin(theta));
  const W = Math.ceil(w * c + h * s);
  const H = Math.ceil(w * s + h * c);

  const BW = Math.max(W, w);
  const BH = Math.max(H, h);
  const ox = (BW - w) >> 1;
  const oy = (BH - h) >> 1;
  const wide = new Float64Array(BW * BH).fill(fill);
  for (let y = 0; y < h; y++) wide.set(src.subarray(y * w, (y + 1) * w), (y + oy) * BW + ox);

  const turned = rotatePlane(wide, BW, BH, theta, fill);
  if (BW === W && BH === H) return { plane: turned, w: W, h: H };

  const cx = (BW - W) >> 1;
  const cy = (BH - H) >> 1;
  const plane = new Float64Array(W * H);
  for (let y = 0; y < H; y++)
    plane.set(turned.subarray((y + cy) * BW + cx, (y + cy) * BW + cx + W), y * W);
  return { plane, w: W, h: H };
}

function periodic(
  res: Float64Array,
  w: number,
  h: number,
  xi: Uint8Array,
  yi: Uint8Array,
): Float64Array {
  const sum = new Float64Array(256);
  const cnt = new Float64Array(256);
  for (let y = 0; y < h; y++) {
    const row = yi[y] * P;
    const off = y * w;
    for (let x = 0; x < w; x++) {
      sum[row + xi[x]] += res[off + x];
      cnt[row + xi[x]]++;
    }
  }
  for (let k = 0; k < 256; k++) sum[k] = cnt[k] ? sum[k] / cnt[k] : 0;
  return sum;
}

function removeAxisMeans(a: Float32Array, w: number, h: number): void {
  for (let y = 0; y < h; y++) {
    let m = 0;
    for (let x = 0; x < w; x++) m += a[y * w + x];
    m /= w;
    for (let x = 0; x < w; x++) a[y * w + x] -= m;
  }
  const col = new Float64Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) col[x] += a[y * w + x];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] -= col[x] / h;
}

export function canvasLuma(px: Pixels, minSide = MIN_SIDE): Float64Array | undefined {
  if (Math.min(px.width, px.height) < minSide) return undefined;
  return canvasLumaOf(plainLuma(px), px.width, px.height);
}

export function plainLuma(px: Pixels): Float64Array {
  const { width: w, height: h, data } = px;
  const luma = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++)
    luma[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  return luma;
}

export function canvasLumaOf(luma: Float64Array, w: number, h: number): Float64Array {
  const blur = gaussianBlur(luma, w, h, 2);
  const hp = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) hp[i] = Math.max(-2, Math.min(2, luma[i] - blur[i]));
  const subtract = (xi: Uint8Array, yi: Uint8Array) => {
    const per = periodic(hp, w, h, xi, yi);
    for (let y = 0; y < h; y++) {
      const row = yi[y] * P;
      const off = y * w;
      for (let x = 0; x < w; x++) {
        const v = per[row + xi[x]];
        hp[off + x] -= v;
        luma[off + x] -= v;
      }
    }
  };
  subtract(
    Uint8Array.from({ length: w }, (_, x) => x % P),
    Uint8Array.from({ length: h }, (_, y) => y % P),
  );

  const w0 = w - (w % P);
  const h0 = h - (h % P);
  if (w0 !== w || h0 !== h) {
    subtract(
      Uint8Array.from({ length: w }, (_, x) => Math.floor(((x + 0.5) * w0) / w) % P),
      Uint8Array.from({ length: h }, (_, y) => Math.floor(((y + 0.5) * h0) / h) % P),
    );
  }
  return luma;
}

export function planeResidual(
  canon: Float64Array,
  w: number,
  h: number,
): { clipped: Float32Array; raw: Float64Array } {
  const n = w * h;
  const blur = gaussianBlur(canon, w, h, 2);
  const raw = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    raw[i] = canon[i] - blur[i];
    mean += Math.max(-CLIP, Math.min(CLIP, raw[i]));
  }
  mean /= n;
  const clipped = new Float32Array(n);
  for (let i = 0; i < n; i++) clipped[i] = Math.max(-CLIP, Math.min(CLIP, raw[i])) - mean;
  removeAxisMeans(clipped, w, h);
  return { clipped, raw };
}

export function canvasParts(
  px: Pixels,
  size = CANVAS_SIZE,
  withFlat = false,
): CanvasParts | undefined {
  const luma = canvasLuma(px);
  return luma ? canvasPartsOf(luma, px.width, px.height, size, withFlat) : undefined;
}

export function canvasPartsOf(
  luma: Float64Array,
  w: number,
  h: number,
  size = CANVAS_SIZE,
  withFlat = false,
): CanvasParts {
  const n = size * size;
  const { clipped, raw } = planeResidual(resizePlane(luma, w, h, size, size), size, size);
  const res = new Int8Array(n);
  for (let i = 0; i < n; i++)
    res[i] = Math.max(-127, Math.min(127, Math.round(clipped[i] * QUANT)));
  const flat = new Uint8Array(withFlat ? n : 0);
  if (withFlat) {
    for (let i = 0; i < n; i++) raw[i] *= raw[i];
    const energy = gaussianBlur(raw, size, size, 3);
    for (let i = 0; i < n; i++) flat[i] = energy[i] < FLAT_ENERGY ? 1 : 0;
  }
  return { res, flat };
}

export function canvasCorrelation(
  res: ArrayLike<number>,
  key: ArrayLike<number>,
  size: number,
): { z: number; positive: number } {
  const nb = Math.floor(size / BLOCK);
  let sum = 0;
  let sq = 0;
  let pos = 0;
  for (let by = 0; by < nb; by++) {
    for (let bx = 0; bx < nb; bx++) {
      let s = 0;
      for (let y = by * BLOCK; y < (by + 1) * BLOCK; y++) {
        const off = y * size;
        for (let x = bx * BLOCK; x < (bx + 1) * BLOCK; x++) s += res[off + x] * key[off + x];
      }
      sum += s;
      sq += s * s;
      if (s > 0) pos++;
    }
  }
  return { z: sq > 0 ? sum / Math.sqrt(sq) : 0, positive: nb ? pos / (nb * nb) : 0 };
}

function assemble(num: Float32Array, den: Uint16Array, size: number): Float32Array {
  const out = new Float32Array(num.length);
  for (let i = 0; i < num.length; i++) out[i] = den[i] ? num[i] / Math.sqrt(den[i]) : 0;

  removeAxisMeans(out, size, size);
  return out;
}

export function buildCanvasKey(
  id: string,
  name: string,
  provider: string,
  parts: readonly CanvasParts[],
  size = CANVAS_SIZE,
  builtin = false,
): CanvasKey {
  const n = size * size;
  if (parts.length < 2) throw new Error('参照画像は 2 枚以上必要です');
  if (parts.some((p) => p.res.length !== n || p.flat.length !== n))
    throw new Error('参照画像の残差の大きさが合いません');
  const num = new Float32Array(n);
  const den = new Uint16Array(n);
  for (const p of parts) {
    for (let i = 0; i < n; i++) {
      if (p.flat[i]) {
        num[i] += p.res[i];
        den[i]++;
      }
    }
  }

  const num1 = new Float32Array(n);
  const den1 = new Uint16Array(n);
  const loo = parts.map((p) => {
    for (let i = 0; i < n; i++) {
      num1[i] = p.flat[i] ? num[i] - p.res[i] : num[i];
      den1[i] = p.flat[i] ? den[i] - 1 : den[i];
    }
    return canvasCorrelation(p.res, assemble(num1, den1, size), size).z;
  });
  const full = assemble(num, den, size);

  const sample: number[] = [];
  for (let i = 0; i < n; i += 97) sample.push(Math.abs(full[i]));
  sample.sort((a, b) => a - b);
  const top = sample[Math.floor(sample.length * 0.999)] || 1;
  const data = new Int8Array(n);
  for (let i = 0; i < n; i++)
    data[i] = Math.max(-127, Math.min(127, Math.round((full[i] / top) * 127)));
  return { id, name, provider, size, count: parts.length, loo, builtin, data };
}

const median = (v: readonly number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length
    ? s.length % 2
      ? s[s.length >> 1]
      : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
    : 0;
};

export function canvasKeyQuality(k: CanvasKeyInfo): {
  grade: 'good' | 'fair' | 'poor';
  median: number;
  min: number;
} {
  const med = median(k.loo);
  const min = k.loo.length ? Math.min(...k.loo) : 0;
  const grade = k.count >= 6 && med >= 7 ? 'good' : med >= 5 ? 'fair' : 'poor';
  return { grade, median: med, min };
}

export const canvasKeyInfo = ({
  data: _data,
  crop: _crop,
  aspect: _aspect,
  generation: _generation,
  native: _native,
  lockSizes: _lockSizes,
  lockNativeOnly: _lockNativeOnly,
  tag: _tag,
  family: _family,
  refs: _refs,
  group: _group,
  nature: _nature,
  ...info
}: CanvasKey): CanvasKeyInfo => info;

const MAGIC = 'AICANVAS1\n';

export function encodeCanvasKey(k: CanvasKey): Uint8Array {
  const head = new TextEncoder().encode(`${MAGIC}${JSON.stringify(canvasKeyInfo(k))}\n`);
  const n = k.data.length;
  const body = new Uint8Array(Math.ceil(n / 2));

  const nib = (v: number) => Math.max(-8, Math.min(7, Math.round(v / 16))) & 15;
  for (let i = 0; i < n; i += 2)
    body[i >> 1] = (nib(k.data[i]) << 4) | (i + 1 < n ? nib(k.data[i + 1]) : 0);
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

export function decodeCanvasKey(bytes: Uint8Array): CanvasKey {
  if (new TextDecoder().decode(bytes.subarray(0, MAGIC.length)) !== MAGIC)
    throw new Error('鍵ファイルではありません');
  const end = bytes.indexOf(10, MAGIC.length);
  if (end < 0 || end > 65536) throw new Error('鍵ファイルのヘッダが壊れています');
  const info = JSON.parse(
    new TextDecoder().decode(bytes.subarray(MAGIC.length, end)),
  ) as Partial<CanvasKeyInfo>;
  const size = info.size;
  if (!Number.isInteger(size) || size! < 256 || size! > 4096)
    throw new Error('鍵ファイルの正規化サイズが不正です');
  const n = size! * size!;
  const body = bytes.subarray(end + 1);
  if (body.length !== Math.ceil(n / 2)) throw new Error('鍵ファイルの長さが合いません');
  const data = new Int8Array(n);
  const signed = (v: number) => (v > 7 ? v - 16 : v) * 16;
  for (let i = 0; i < n; i += 2) {
    data[i] = signed(body[i >> 1] >> 4);
    if (i + 1 < n) data[i + 1] = signed(body[i >> 1] & 15);
  }
  const loo = Array.isArray(info.loo)
    ? info.loo.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    : [];
  return {
    id: typeof info.id === 'string' && /^[\w.-]{1,40}$/.test(info.id) ? info.id : 'key',
    name: String(info.name ?? '名前なし').slice(0, 80),
    provider: String(info.provider ?? '').slice(0, 40),
    size: size!,
    count: Number.isInteger(info.count) && info.count! > 0 ? info.count! : loo.length,
    loo,
    builtin: info.builtin === true,
    data,
  };
}

function orient(res: Int8Array, size: number, o: number): Int8Array {
  if (o === 0) return res;
  const out = new Int8Array(res.length);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sx = o & 4 ? y : x;
      let sy = o & 4 ? x : y;
      if (o & 1) sx = size - 1 - sx;
      if (o & 2) sy = size - 1 - sy;
      out[y * size + x] = res[sy * size + sx];
    }
  }
  return out;
}

export const ORIENT_LABEL = [
  '',
  '左右反転',
  '上下反転',
  '180° 回転',
  '90° 回転 + 反転',
  '90° 回転',
  '90° 回転',
  '90° 回転 + 反転',
];

export interface CanvasMatch {
  key: CanvasKeyInfo;

  z: number;
  positive: number;

  orient: number;

  inverted: boolean;

  tested: number;
  level: 'none' | 'hint' | 'match' | 'strong' | 'definitive';
}

export const CANVAS_LEVELS = { hint: 4.5, match: 6, strong: 7.5, definitive: 9 } as const;
const EXTRA_MARGIN = 0.5;

export const NULL_SD = 1.25;

export function canvasMatch(res: Int8Array, key: CanvasKey): CanvasMatch {
  const info = canvasKeyInfo(key);
  const grade = (z: number, margin: number): CanvasMatch['level'] =>
    z >= CANVAS_LEVELS.definitive + margin
      ? 'definitive'
      : z >= CANVAS_LEVELS.strong + margin
        ? 'strong'
        : z >= CANVAS_LEVELS.match + margin
          ? 'match'
          : z >= CANVAS_LEVELS.hint + margin
            ? 'hint'
            : 'none';
  const first = canvasCorrelation(res, key.data, key.size);
  let best: CanvasMatch = {
    key: info,
    z: first.z,
    positive: first.positive,
    orient: 0,
    inverted: false,
    tested: 1,
    level: grade(first.z, 0),
  };
  if (best.level === 'match' || best.level === 'strong' || best.level === 'definitive') return best;
  const rank = ['none', 'hint', 'match', 'strong', 'definitive'];
  const consider = (z: number, positive: number, o: number, inverted: boolean) => {
    const level = grade(z, EXTRA_MARGIN);

    if (
      rank.indexOf(level) >= 2 &&
      (rank.indexOf(level) > rank.indexOf(best.level) || (level === best.level && z > best.z))
    )
      best = { key: info, z, positive, orient: o, inverted, tested: 16, level };
  };
  consider(-first.z, 1 - first.positive, 0, true);
  for (let o = 1; o < 8; o++) {
    const c = canvasCorrelation(orient(res, key.size, o), key.data, key.size);
    consider(c.z, c.positive, o, false);
    consider(-c.z, 1 - c.positive, o, true);
  }
  return { ...best, tested: 16 };
}
