import {
  type CanvasKey,
  canvasCorrelation,
  canvasPartsOf,
  planeResidual,
  resizePlane,
  rotatePlane,
} from './canvaskey';
import { fft2dRect } from './fft';

export interface CenterTurn {
  key: CanvasKey;

  theta: number;

  scale: number;

  z: number;
}

const LONG = 640;
const NR = 512;
const NP = 2048;
const R0 = 40;

const TURN_MAX = (45 * Math.PI) / 180;
const SCALE_MIN = 0.97;
const SCALE_MAX = 1.75;

export const CENTER_TURN_MIN = 7.5;
const MIN_SIDE = 320;

const FLAT_N = 2048;
const FLAT_PEAK = 10;
const FLAT_RADIUS = 6;
const flatKeys = new WeakMap<CanvasKey, Float64Array>();

export const flatKeyReady = (k: CanvasKey): boolean => flatKeys.has(k);

export function flatKey(k: CanvasKey): Float64Array {
  const cached = flatKeys.get(k);
  if (cached) return cached;
  const N = FLAT_N;
  const re = resizePlane(Float64Array.from(k.data), k.size, k.size, N, N);
  const im = new Float64Array(N * N);
  fft2dRect(re, im, N, N);
  const pw = new Float64Array(N * N);
  for (let i = 0; i < N * N; i++) pw[i] = re[i] * re[i] + im[i] * im[i];

  const R = FLAT_RADIUS;
  const area = (2 * R + 1) ** 2 - 1;
  const box = (src: Float64Array): Float64Array => {
    const tmp = new Float64Array(N * N);
    const out = new Float64Array(N * N);
    for (let y = 0; y < N; y++) {
      const o = y * N;
      let sum = 0;
      for (let x = -R; x <= R; x++) sum += src[o + ((x + N) % N)];
      for (let x = 0; x < N; x++) {
        tmp[o + x] = sum;
        sum += src[o + ((x + R + 1) % N)] - src[o + ((x - R + N) % N)];
      }
    }
    for (let x = 0; x < N; x++) {
      let sum = 0;
      for (let y = -R; y <= R; y++) sum += tmp[((y + N) % N) * N + x];
      for (let y = 0; y < N; y++) {
        out[y * N + x] = sum;
        sum += tmp[((y + R + 1) % N) * N + x] - tmp[((y - R + N) % N) * N + x];
      }
    }
    return out;
  };
  const mark = new Uint8Array(N * N);

  const work = Float64Array.from(pw);
  for (let pass = 0; pass < 2; pass++) {
    const sums = box(work);
    for (let i = 0; i < N * N; i++) {
      const base = (sums[i] - work[i]) / area;
      if (pw[i] >= FLAT_PEAK * base) {
        mark[i] = 1;
        work[i] = base;
      }
    }
  }

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (!mark[y * N + x]) continue;
      const fy = y < N / 2 ? y : y - N;
      const fx = x < N / 2 ? x : x - N;
      if (Math.abs(fx) <= 2 && Math.abs(fy) <= 2) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const i = ((y + dy + N) % N) * N + ((x + dx + N) % N);
          re[i] = 0;
          im[i] = 0;
        }
      }
    }
  }

  for (let i = 0; i < N * N; i++) im[i] = -im[i];
  fft2dRect(re, im, N, N);
  const flat = resizePlane(re, N, N, k.size, k.size);
  flatKeys.set(k, flat);
  return flat;
}

function logPolar(
  v: ArrayLike<number>,
  w: number,
  h: number,
  rmax: number,
  out: Float64Array,
): void {
  out.fill(0);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const d = Math.log(rmax / R0) / NR;
  const { cos, sin } = trig();
  let sum = 0;
  let n = 0;
  for (let i = 0; i < NR; i++) {
    const r = R0 * Math.exp(i * d);
    const o = i * NP;
    for (let j = 0; j < NP; j++) {
      const x = cx + r * cos[j];
      const y = cy + r * sin[j];
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) continue;
      const fx = x - x0;
      const fy = y - y0;
      const p = y0 * w + x0;

      const val =
        ((1 - fy) * ((1 - fx) * v[p] + fx * v[p + 1]) +
          fy * ((1 - fx) * v[p + w] + fx * v[p + w + 1])) *
          r || 1e-12;
      out[o + j] = val;
      sum += val;
      n++;
    }
  }
  const mean = sum / Math.max(1, n);
  for (let k = 0; k < out.length; k++) if (out[k] !== 0) out[k] -= mean;
}

let tables: { cos: Float64Array; sin: Float64Array } | undefined;
function trig(): { cos: Float64Array; sin: Float64Array } {
  tables ??= {
    cos: Float64Array.from({ length: NP }, (_, j) => Math.cos((2 * Math.PI * j) / NP)),
    sin: Float64Array.from({ length: NP }, (_, j) => Math.sin((2 * Math.PI * j) / NP)),
  };
  return tables;
}

export function centerTurns(
  luma: Float64Array,
  w: number,
  h: number,
  keys: readonly CanvasKey[],
  force = false,
): CenterTurn[] {
  const use = keys.filter((k) => !k.native && k.data.length === k.size * k.size);
  if (use.length === 0) return [];
  const f = Math.min(1, LONG / Math.max(w, h));
  const sw = Math.round(w * f);
  const sh = Math.round(h * f);
  if (Math.min(sw, sh) < MIN_SIDE) return [];
  const res = planeResidual(f < 1 ? resizePlane(luma, w, h, sw, sh) : luma, sw, sh).clipped;
  const rmax = Math.hypot(sw, sh) / 2;
  const d = Math.log(rmax / R0) / NR;
  const total = NR * NP;
  const are = new Float64Array(total);
  const aim = new Float64Array(total);
  logPolar(res, sw, sh, rmax, are);
  fft2dRect(are, aim, NP, NR);
  const fre = new Float64Array(total);
  const fim = new Float64Array(total);
  const qre = new Float64Array(total);
  const qim = new Float64Array(total);
  const jw = Math.round((TURN_MAX / (2 * Math.PI)) * NP);
  const i0 = -Math.round(Math.log(1 / SCALE_MIN) / d);
  const i1 = Math.round(Math.log(SCALE_MAX) / d);
  const out: CenterTurn[] = [];

  const peak = (c: Float64Array, sign: number, key: CanvasKey): void => {
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < total; i++) {
      s1 += c[i];
      s2 += c[i] * c[i];
    }

    const mean = (sign * s1) / total;
    const sd = Math.sqrt(Math.max(1e-300, s2 / total - mean * mean));
    const at = (di: number, dj: number) => sign * c[((di + NR) % NR) * NP + ((dj + NP) % NP)];
    let best = -Infinity;
    let bi = 0;
    let bj = 0;
    for (let di = i0; di <= i1; di++) {
      const o = ((di + NR) % NR) * NP;
      for (let dj = -jw; dj <= jw; dj++) {
        const v = sign * c[o + ((dj + NP) % NP)];
        if (v > best) {
          best = v;
          bi = di;
          bj = dj;
        }
      }
    }
    const z = (best - mean) / sd;
    if (!force && z < CENTER_TURN_MIN) return;
    const vertex = (a: number, b: number, cc: number) => {
      const den = a - 2 * b + cc;
      return den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - cc)) / den)) : 0;
    };
    const oj = vertex(at(bi, bj - 1), best, at(bi, bj + 1));
    const oi = vertex(at(bi - 1, bj), best, at(bi + 1, bj));
    out.push({ key, theta: ((bj + oj) * 2 * Math.PI) / NP, scale: Math.exp((bi + oi) * d), z });
  };

  for (let n = 0; n < use.length; n += 2) {
    const ka = use[n];
    const kb = use[n + 1];
    logPolar(resizePlane(flatKey(ka), ka.size, ka.size, sw, sh), sw, sh, rmax, fre);
    if (kb) logPolar(resizePlane(flatKey(kb), kb.size, kb.size, sw, sh), sw, sh, rmax, fim);
    else fim.fill(0);
    fft2dRect(fre, fim, NP, NR);
    for (let i = 0; i < NR; i++) {
      const mi = ((NR - i) % NR) * NP;
      const o = i * NP;
      for (let j = 0; j < NP; j++) {
        const p = o + j;
        const m = mi + ((NP - j) % NP);

        const kar = (fre[p] + fre[m]) / 2;
        const kai = (fim[p] - fim[m]) / 2;
        const kbr = (fim[p] + fim[m]) / 2;
        const kbi = (fre[m] - fre[p]) / 2;

        const zr = are[p] * kar + aim[p] * kai - (aim[p] * kbr - are[p] * kbi);
        const zi = aim[p] * kar - are[p] * kai + (are[p] * kbr + aim[p] * kbi);
        qre[p] = zr;
        qim[p] = -zi;
      }
    }
    fft2dRect(qre, qim, NP, NR);

    peak(qre, 1, ka);
    if (kb) peak(qim, -1, kb);
  }
  return out.sort((a, b) => b.z - a.z);
}

export function straightenScale(theta: number, w: number, h: number): number {
  const c = Math.cos(Math.abs(theta));
  const s = Math.sin(Math.abs(theta));
  return 1 / Math.min(w / (w * c + h * s), h / (w * s + h * c));
}

export function inscribedFrame(theta: number, w: number, h: number): [number, number] {
  const c = Math.cos(Math.abs(theta));
  const s = Math.sin(Math.abs(theta));
  return [w * c + h * s, w * s + h * c];
}

export function restoreFrame(
  luma: Float64Array,
  w: number,
  h: number,
  theta: number,
  fw: number,
  fh: number,
  fill: number,
): { plane: Float64Array; w: number; h: number } {
  const back = rotatePlane(luma, w, h, theta, fill);
  const W = Math.max(8, Math.round(fw));
  const H = Math.max(8, Math.round(fh));
  const plane = new Float64Array(W * H).fill(fill);
  const ox = Math.round((W - w) / 2);
  const oy = Math.round((H - h) / 2);
  for (let y = 0; y < h; y++) {
    const ty = y + oy;
    if (ty < 0 || ty >= H) continue;
    const x0 = Math.max(0, -ox);
    const x1 = Math.min(w, W - ox);
    if (x1 > x0) plane.set(back.subarray(y * w + x0, y * w + x1), ty * W + ox + x0);
  }
  return { plane, w: W, h: H };
}

const COARSE = 512;
const COARSE_LONG = 768;
const coarseKeys = new WeakMap<CanvasKey, Float64Array>();

export type TurnShape = 'straighten' | 'inscribed' | 'keep' | 'free';
export interface RefinedTurn extends CenterTurn {
  frame: [number, number];

  coarse: number;
  shape: TurnShape;
}

export function refineTurn(
  luma: Float64Array,
  w: number,
  h: number,
  turn: CenterTurn,
): RefinedTurn {
  let key = coarseKeys.get(turn.key);
  if (!key) {
    key = resizePlane(flatKey(turn.key), turn.key.size, turn.key.size, COARSE, COARSE);
    coarseKeys.set(turn.key, key);
  }
  const f = Math.min(1, COARSE_LONG / Math.max(w, h));
  const sw = Math.round(w * f);
  const sh = Math.round(h * f);
  const small = f < 1 ? resizePlane(luma, w, h, sw, sh) : luma;
  let mean = 0;
  for (let i = 0; i < small.length; i++) mean += small[i];
  mean /= small.length;
  const zAt = (theta: number, frame: [number, number]): number => {
    const r = restoreFrame(small, sw, sh, theta, frame[0] * f, frame[1] * f, mean);
    return canvasCorrelation(canvasPartsOf(r.plane, r.w, r.h, COARSE).res, key!, COARSE).z;
  };
  const near = (frame: [number, number]) =>
    Math.abs(Math.sqrt((frame[0] * frame[1]) / (w * h)) / turn.scale - 1) < 0.03;
  const shapes: { shape: TurnShape; frame: (theta: number) => [number, number] }[] = [
    { shape: 'free', frame: () => [w * turn.scale, h * turn.scale] },
  ];
  const straight = (theta: number): [number, number] => [
    w * straightenScale(theta, w, h),
    h * straightenScale(theta, w, h),
  ];
  if (near(straight(turn.theta))) shapes.push({ shape: 'straighten', frame: straight });
  if (near(inscribedFrame(turn.theta, w, h)))
    shapes.push({ shape: 'inscribed', frame: (theta) => inscribedFrame(theta, w, h) });
  if (near([w, h])) shapes.push({ shape: 'keep', frame: () => [w, h] });
  let best: { z: number; theta: number; frame: [number, number]; shape: TurnShape } = {
    z: -Infinity,
    theta: turn.theta,
    frame: [w * turn.scale, h * turn.scale],
    shape: 'free',
  };
  for (const s of shapes) {
    const z = zAt(turn.theta, s.frame(turn.theta));
    if (z > best.z) best = { z, theta: turn.theta, frame: s.frame(turn.theta), shape: s.shape };
  }
  const rule = shapes.find((s) => s.shape === best.shape)!;
  const step = (0.04 * Math.PI) / 180;
  for (let it = -4; it <= 4; it++) {
    if (it === 0) continue;
    const theta = turn.theta + it * step;
    const z = zAt(theta, rule.frame(theta));
    if (z > best.z) best = { z, theta, frame: rule.frame(theta), shape: best.shape };
  }
  return {
    key: turn.key,
    theta: best.theta,
    scale: turn.scale,
    z: turn.z,
    frame: best.frame,
    coarse: best.z,
    shape: best.shape,
  };
}
