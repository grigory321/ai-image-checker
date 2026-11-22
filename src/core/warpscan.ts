import { type CanvasKey, canvasCorrelation, canvasPartsOf, resizePlane } from './canvaskey';
import { flatKey } from './centerturn';

const C = 512;

const C2 = 1024;

const AMOUNT_MAX = 0.1;
const STEP_PX = 0.6;

const ROTATE_MAX = (12 * Math.PI) / 180;

export const WARP_COARSE_MIN = 5;

export type Quad = [[number, number], [number, number], [number, number], [number, number]];
export type WarpKind =
  | 'shear-x'
  | 'shear-y'
  | 'keystone-top'
  | 'keystone-bottom'
  | 'keystone-left'
  | 'keystone-right'
  | 'rotate';
export type WarpShape = 'crop' | 'keep' | 'expand' | 'fill' | 'inscribed';

export interface WarpHit {
  key: CanvasKey;
  kind: WarpKind;
  shape: WarpShape;

  amount: number;

  quad: Quad;

  z: number;
}

export function squareToQuad(q: Quad): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const sx = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

export function invert3(m: readonly number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = c * h - b * i;
  const Cc = b * f - c * e;
  const det = a * A + d * B + g * Cc;
  return [
    A / det,
    B / det,
    Cc / det,
    (f * g - d * i) / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
}

function warpInto(
  res: ArrayLike<number>,
  n: number,
  inv: readonly number[],
  out: Float32Array,
): void {
  for (let Y = 0; Y < n; Y++) {
    const V = (Y + 0.5) / n;
    let nu = inv[1] * V + inv[2] + inv[0] * (0.5 / n);
    let nv = inv[4] * V + inv[5] + inv[3] * (0.5 / n);
    let nd = inv[7] * V + inv[8] + inv[6] * (0.5 / n);
    const du = inv[0] / n;
    const dv = inv[3] / n;
    const dd = inv[6] / n;
    const o = Y * n;
    for (let X = 0; X < n; X++, nu += du, nv += dv, nd += dd) {
      const fx = (nu / nd) * n - 0.5;
      const fy = (nv / nd) * n - 0.5;
      if (!(fx > -0.5 && fy > -0.5 && fx < n - 0.5 && fy < n - 0.5)) {
        out[o + X] = 0;
        continue;
      }
      const x0 = fx < 0 ? 0 : fx >= n - 1 ? n - 2 : fx | 0;
      const y0 = fy < 0 ? 0 : fy >= n - 1 ? n - 2 : fy | 0;
      const tx = Math.min(1, Math.max(0, fx - x0));
      const ty = Math.min(1, Math.max(0, fy - y0));
      const i = y0 * n + x0;
      out[o + X] =
        (1 - ty) * ((1 - tx) * res[i] + tx * res[i + 1]) +
        ty * ((1 - tx) * res[i + n] + tx * res[i + n + 1]);
    }
  }
}

function families(
  w: number,
  h: number,
): {
  kind: WarpKind;
  shape: WarpShape;
  step: number;
  max?: number;
  quad: (a: number) => Quad | undefined;
}[] {
  const out: {
    kind: WarpKind;
    shape: WarpShape;
    step: number;
    max?: number;
    quad: (a: number) => Quad | undefined;
  }[] = [];

  const shear = (kind: 'shear-x' | 'shear-y', shape: WarpShape) => {
    const [along, across] = kind === 'shear-x' ? [w, h] : [h, w];
    const quad = (a: number): Quad | undefined => {
      const shift = Math.abs(a) * across;

      const full = shape === 'crop' ? along + shift : shape === 'keep' ? along : along - shift;
      if (full < along / 2) return undefined;

      const at = (t: number, s: number): number => {
        const base =
          shape === 'crop'
            ? a < 0
              ? shift
              : 0
            : shape === 'keep'
              ? -(a * across) / 2
              : a < 0
                ? 0
                : -shift;
        return (t + a * across * s + base) / full;
      };
      const p = (t: number, s: number): [number, number] =>
        kind === 'shear-x' ? [at(t, s), s] : [s, at(t, s)];
      return kind === 'shear-x'
        ? [p(0, 0), p(along, 0), p(along, 1), p(0, 1)]
        : [p(0, 0), p(0, 1), p(along, 1), p(along, 0)];
    };

    out.push({ kind, shape, step: (STEP_PX / C) * (along / across), quad });
  };
  for (const kind of ['shear-x', 'shear-y'] as const)
    for (const shape of ['crop', 'keep', 'expand'] as const) shear(kind, shape);

  const stone = (kind: WarpKind, quad: (a: number) => Quad) =>
    out.push({ kind, shape: 'fill', step: STEP_PX / C, quad });
  stone('keystone-top', (a) => [
    [a, 0],
    [1 - a, 0],
    [1, 1],
    [0, 1],
  ]);
  stone('keystone-bottom', (a) => [
    [0, 0],
    [1, 0],
    [1 - a, 1],
    [a, 1],
  ]);
  stone('keystone-left', (a) => [
    [0, a],
    [1, 0],
    [1, 1],
    [0, 1 - a],
  ]);
  stone('keystone-right', (a) => [
    [0, 0],
    [1, a],
    [1, 1 - a],
    [0, 1],
  ]);

  out.push({
    kind: 'rotate',
    shape: 'inscribed',
    step: STEP_PX / C / 0.7,
    max: ROTATE_MAX,
    quad: (a) => {
      const c = Math.cos(a);
      const s = Math.sin(a);
      const w0 = w * Math.abs(c) + h * Math.abs(s);
      const h0 = w * Math.abs(s) + h * Math.abs(c);
      const p = (dx: number, dy: number): [number, number] => [
        0.5 + (c * dx - s * dy) / w0,
        0.5 + (s * dx + c * dy) / h0,
      ];
      return [p(-w / 2, -h / 2), p(w / 2, -h / 2), p(w / 2, h / 2), p(-w / 2, h / 2)];
    },
  });
  return out;
}

const coarseKeys = new WeakMap<CanvasKey, Map<number, Float64Array>>();
function keyAt(k: CanvasKey, n: number): Float64Array {
  let m = coarseKeys.get(k);
  if (!m) coarseKeys.set(k, (m = new Map()));
  let v = m.get(n);
  if (!v) m.set(n, (v = n === k.size ? flatKey(k) : resizePlane(flatKey(k), k.size, k.size, n, n)));
  return v;
}

export function warpCandidates(
  luma: Float64Array,
  w: number,
  h: number,
  keys: readonly CanvasKey[],
  min = WARP_COARSE_MIN,
): WarpHit[] {
  if (keys.length === 0) return [];
  const res = canvasPartsOf(luma, w, h, C).res;
  const warped = new Float32Array(C * C);
  const best = new Map<CanvasKey, WarpHit>();
  for (const f of families(w, h)) {
    const n = Math.floor((f.max ?? AMOUNT_MAX) / f.step);
    for (let i = -n; i <= n; i++) {
      if (i === 0) continue;
      const a = i * f.step;
      const quad = f.quad(a);
      if (!quad) continue;
      warpInto(res, C, invert3(squareToQuad(quad)), warped);
      for (const k of keys) {
        const z = canvasCorrelation(warped, keyAt(k, C), C).z;
        const b = best.get(k);
        if (z >= min && (!b || z > b.z))
          best.set(k, { key: k, kind: f.kind, shape: f.shape, amount: a, quad, z });
      }
    }
  }
  return [...best.values()].sort((a, b) => b.z - a.z);
}

export function refineWarp(luma: Float64Array, w: number, h: number, hit: WarpHit): WarpHit {
  let quad = hit.quad.map((p) => [...p]) as Quad;
  let z = hit.z;
  for (const [n, steps] of [
    [C, [0.5, 0.25]],
    [C2, [0.5, 0.25]],
  ] as const) {
    const res = canvasPartsOf(luma, w, h, n).res;
    const key = keyAt(hit.key, n);
    const warped = new Float32Array(n * n);
    const at = (q: Quad): number => {
      warpInto(res, n, invert3(squareToQuad(q)), warped);
      return canvasCorrelation(warped, key, n).z;
    };
    z = at(quad);
    for (const step of steps) {
      for (let round = 0; round < 4; round++) {
        let moved = false;
        for (let c = 0; c < 4; c++) {
          for (let axis = 0; axis < 2; axis++) {
            for (const dir of [-1, 1]) {
              for (;;) {
                const q = quad.map((p) => [...p]) as Quad;
                q[c][axis] += (dir * step) / n;
                const v = at(q);
                if (v <= z) break;
                z = v;
                quad = q;
                moved = true;
              }
            }
          }
        }
        if (!moved) break;
      }
    }
  }
  return { ...hit, quad, z };
}

export function restoreWarp(
  plane: Float64Array,
  w: number,
  h: number,
  quad: Quad,
  fill: number,
  maxSide = 4096,
): { plane: Float64Array; w: number; h: number } {
  const len = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  const qw = (len(quad[0], quad[1]) + len(quad[3], quad[2])) / 2;
  const qh = (len(quad[0], quad[3]) + len(quad[1], quad[2])) / 2;
  const f = Math.min(1, maxSide / Math.max(w / qw, h / qh));
  const W = Math.max(1, Math.round((w / qw) * f));
  const H = Math.max(1, Math.round((h / qh) * f));
  const inv = invert3(squareToQuad(quad));
  const out = new Float64Array(W * H);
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
  for (let Y = 0; Y < H; Y++) {
    const V = (Y + 0.5) / H;
    for (let X = 0; X < W; X++) {
      const U = (X + 0.5) / W;
      const d = inv[6] * U + inv[7] * V + inv[8];
      const u = ((inv[0] * U + inv[1] * V + inv[2]) / d) * w - 0.5;
      const v = ((inv[3] * U + inv[4] * V + inv[5]) / d) * h - 0.5;
      if (!(u > -0.5 && v > -0.5 && u < w - 0.5 && v < h - 0.5)) {
        out[Y * W + X] = fill;
        continue;
      }
      const iu = Math.floor(u);
      const iv = Math.floor(v);
      weights(u - iu, wx);
      weights(v - iv, wy);
      let acc = 0;
      for (let j = 0; j < 4; j++) {
        const r = Math.min(h - 1, Math.max(0, iv - 1 + j)) * w;
        let row = 0;
        for (let i = 0; i < 4; i++)
          row += wx[i] * plane[r + Math.min(w - 1, Math.max(0, iu - 1 + i))];
        acc += wy[j] * row;
      }
      out[Y * W + X] = acc;
    }
  }
  return { plane: out, w: W, h: H };
}
