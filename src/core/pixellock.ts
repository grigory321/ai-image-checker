import { Fft2d } from './canvascrop';
import { type CanvasKey, planeResidual, resizePlane, rotatePlane } from './canvaskey';

export const LOCK_LEVELS = { match: 8, strong: 10, definitive: 12 } as const;

const N1 = 1024;

const DEC = 4;
const N4 = N1 / DEC;
const S_MIN = 0.45;
const S_MAX = 1.6;
const S_STEP = 1.008;

const CLIP4 = 0.12;

const COARSE_MIN = 5.8;

const COARSE_SURE = 10;

const AREA_MAX = 9;

const MIN_NATIVE = 128;

export const LOCK_MIN_SIDE = 128;

export const LOCK_NATIVE_MAX_AREA = AREA_MAX * N1 * N1;

const LOW_CUT = 8;
const REFINE_WIDE = 0.003;
const REFINE_FINE = 0.0015;

export interface LockTrace {
  key: string;
  level: 'none' | 'match' | 'strong' | 'definitive';

  z: number;

  scale: number;

  x: number;
  y: number;

  frame: [number, number];

  image: [number, number];

  native?: number;

  coarse?: number;
  coarseScale?: number;

  tried: number;
}

interface Prepared {
  w0: number;
  h0: number;

  tpl: Float32Array;

  fullRe: Float32Array;
  fullIm: Float32Array;

  decRe: Float32Array;
  decIm: Float32Array;
}

const prepared = new WeakMap<CanvasKey, Prepared>();
const EMPTY = new Float32Array(0);

export function warmLockKey(keys: readonly CanvasKey[]): boolean {
  const todo = keys.filter(
    (k) => k.native && k.data.length === k.size * k.size && !prepared.has(k),
  );
  if (todo.length === 0) return false;
  prepare(todo[0]);
  return todo.length > 1;
}
const ffts = new Map<number, Fft2d>();
const fftOf = (n: number): Fft2d => {
  let f = ffts.get(n);
  if (!f) {
    f = new Fft2d(n);
    ffts.set(n, f);
  }
  return f;
};

interface Buffers {
  fre: Float64Array;
  fim: Float64Array;
  qre: Float64Array;
  qim: Float64Array;
}
const buffers = new Map<number, Buffers>();
const buffersOf = (n: number): Buffers => {
  let b = buffers.get(n);
  if (!b) {
    b = {
      fre: new Float64Array(n * n),
      fim: new Float64Array(n * n),
      qre: new Float64Array(n * n),
      qim: new Float64Array(n * n),
    };
    buffers.set(n, b);
  }
  return b;
};

function fold(src: ArrayLike<number>, sw: number, sh: number, dst: Float64Array, n: number): void {
  dst.fill(0);
  for (let y = 0; y < sh; y++) {
    const o = (y % n) * n;
    const so = y * sw;
    for (let x0 = 0; x0 < sw; x0 += n) {
      const len = Math.min(n, sw - x0);
      for (let x = 0; x < len; x++) dst[o + x] += src[so + x0 + x];
    }
  }
}

function forward(n: number, re: Float64Array, im: Float64Array, rows = n): void {
  im.fill(0);
  const fft = fftOf(n);
  fft.rows(re, im, Math.min(n, rows));
  fft.cols(re, im, n / 2 + 1);
}

function halfSpectrum(
  n: number,
  src: ArrayLike<number>,
  sw: number,
  sh: number,
): { re: Float32Array; im: Float32Array } {
  const { fre, fim } = buffersOf(n);
  fold(src, sw, sh, fre, n);
  forward(n, fre, fim, sh);
  const half = n / 2 + 1;
  const re = new Float32Array(n * half);
  const im = new Float32Array(n * half);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < half; x++) {
      re[y * half + x] = fre[y * n + x];
      im[y * half + x] = fim[y * n + x];
    }
  }
  return { re, im };
}

function equalize(a: Float64Array, n: number, r: number): void {
  const sq = new Float64Array(n * n);
  for (let i = 0; i < a.length; i++) sq[i] = a[i] * a[i];

  const tmp = new Float64Array(n * n);
  for (let y = 0; y < n; y++) {
    const o = y * n;
    let run = 0;
    for (let x = -r; x <= r; x++) run += sq[o + ((x + n) % n)];
    for (let x = 0; x < n; x++) {
      tmp[o + x] = run;
      run += sq[o + ((x + r + 1) % n)] - sq[o + ((x - r + n) % n)];
    }
  }
  const col = new Float64Array(n);
  for (let y = -r; y <= r; y++) {
    const o = ((y + n) % n) * n;
    for (let x = 0; x < n; x++) col[x] += tmp[o + x];
  }
  let total = 0;
  for (let i = 0; i < sq.length; i++) total += sq[i];

  const floor = 0.05 * (total / (n * n)) * (2 * r + 1) ** 2;
  for (let y = 0; y < n; y++) {
    const o = y * n;
    for (let x = 0; x < n; x++) a[o + x] /= Math.sqrt(Math.max(floor, col[x]));
    const add = ((y + r + 1) % n) * n;
    const sub = ((y - r + n) % n) * n;
    for (let x = 0; x < n; x++) col[x] += tmp[add + x] - tmp[sub + x];
  }
}

function templateSpectrum(
  n: number,
  src: ArrayLike<number>,
  sw: number,
  sh: number,
  radius: number,
): { re: Float32Array; im: Float32Array } {
  const folded = new Float64Array(n * n);
  fold(src, sw, sh, folded, n);
  equalize(folded, n, radius);
  return halfSpectrum(n, folded, n, n);
}

function prepare(k: CanvasKey): Prepared {
  let p = prepared.get(k);
  if (p) return p;
  const [w0, h0] = k.native!;
  const tpl64 = resizePlane(Float64Array.from(k.data), k.size, k.size, w0, h0);
  const tpl = Float32Array.from(tpl64);
  const full = templateSpectrum(N1, tpl, w0, h0, 24);

  if (k.lockNativeOnly) {
    p = { w0, h0, tpl, fullRe: full.re, fullIm: full.im, decRe: EMPTY, decIm: EMPTY };
    prepared.set(k, p);
    return p;
  }

  const dw = Math.floor(w0 / DEC);
  const dh = Math.floor(h0 / DEC);
  const dec = new Float64Array(dw * dh);
  let mean = 0;
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      let s = 0;
      for (let j = 0; j < DEC; j++)
        for (let i = 0; i < DEC; i++) s += tpl[(y * DEC + j) * w0 + x * DEC + i];
      dec[y * dw + x] = s;
      mean += s;
    }
  }
  mean /= dw * dh;
  for (let i = 0; i < dec.length; i++) dec[i] -= mean;
  const coarse = templateSpectrum(N4, dec, dw, dh, 6);

  const halfN = N4 / 2 + 1;
  for (let y = 0; y < N4; y++) {
    const fy = y <= N4 / 2 ? y : N4 - y;
    for (let x = 0; x < halfN; x++) {
      if (x * x + fy * fy < LOW_CUT * LOW_CUT) {
        coarse.re[y * halfN + x] = 0;
        coarse.im[y * halfN + x] = 0;
      }
    }
  }
  p = { w0, h0, tpl, fullRe: full.re, fullIm: full.im, decRe: coarse.re, decIm: coarse.im };
  prepared.set(k, p);
  return p;
}

interface Peak {
  z: number;
  x: number;
  y: number;
}

function correlate(n: number, kre: Float32Array, kim: Float32Array): Peak {
  const { fre, fim, qre, qim } = buffersOf(n);
  const fft = fftOf(n);
  const half = n / 2 + 1;

  for (let y = 0; y < n; y++) {
    const o = y * n;
    const ko = y * half;
    for (let x = 0; x < half; x++) {
      const ar = fre[o + x];
      const ai = fim[o + x];
      const br = kre[ko + x];
      const bi = kim[ko + x];
      qre[o + x] = ar * br + ai * bi;
      qim[o + x] = ai * br - ar * bi;
    }
  }
  fft.cols(qre, qim, half);

  for (let y = 0; y < n; y++) {
    const o = y * n;
    for (let x = half; x < n; x++) {
      qre[o + x] = qre[o + n - x];
      qim[o + x] = -qim[o + n - x];
    }
  }
  fft.rows(qre, qim);
  let sum = 0;
  let sum2 = 0;
  let best = -Infinity;
  let at = 0;
  const total = n * n;
  for (let i = 0; i < total; i++) {
    const v = qre[i];
    sum += v;
    sum2 += v * v;
    if (v > best) {
      best = v;
      at = i;
    }
  }
  const mean = sum / total;
  const sd = Math.sqrt(Math.max(1e-300, sum2 / total - mean * mean));
  return { z: (best - mean) / sd, x: at % n, y: Math.floor(at / n) };
}

function correlatePair(
  n: number,
  are: Float32Array,
  aim: Float32Array,
  bre: Float32Array,
  bim: Float32Array,
): [Peak, Peak] {
  const { fre, fim, qre, qim } = buffersOf(n);
  const fft = fftOf(n);
  const half = n / 2 + 1;
  for (let y = 0; y < n; y++) {
    const o = y * n;
    const ko = y * half;

    const mo = ((n - y) % n) * n;
    for (let x = 0; x < half; x++) {
      const fr = fre[o + x];
      const fi = fim[o + x];
      const pr = fr * are[ko + x] + fi * aim[ko + x];
      const pi = fi * are[ko + x] - fr * aim[ko + x];
      const sr = fr * bre[ko + x] + fi * bim[ko + x];
      const si = fi * bre[ko + x] - fr * bim[ko + x];
      qre[o + x] = pr - si;
      qim[o + x] = pi + sr;
      if (x > 0 && x < n / 2) {
        qre[mo + n - x] = pr + si;
        qim[mo + n - x] = sr - pi;
      }
    }
  }
  fft.cols(qre, qim);
  fft.rows(qre, qim);
  const total = n * n;
  const peak = (v: Float64Array): Peak => {
    let sum = 0;
    let sum2 = 0;
    let best = -Infinity;
    let at = 0;
    for (let i = 0; i < total; i++) {
      const t = v[i];
      sum += t;
      sum2 += t * t;
      if (t > best) {
        best = t;
        at = i;
      }
    }
    const mean = sum / total;
    const sd = Math.sqrt(Math.max(1e-300, sum2 / total - mean * mean));
    return { z: (best - mean) / sd, x: at % n, y: Math.floor(at / n) };
  };
  return [peak(qre), peak(qim)];
}

function boxTable(
  sn: number,
  r: number,
  dn: number,
): { start: Int32Array; weight: Float64Array; taps: number } {
  const taps = Math.ceil(r) + 1;
  const start = new Int32Array(dn);
  const weight = new Float64Array(dn * taps);
  for (let i = 0; i < dn; i++) {
    const a = i * r;
    const b = a + r;
    const i0 = Math.min(sn - 1, Math.floor(a));
    start[i] = i0;
    for (let t = 0; t < taps; t++) {
      const lo = Math.max(a, i0 + t);
      const hi = Math.min(b, i0 + t + 1);
      weight[i * taps + t] = hi > lo && i0 + t < sn ? (hi - lo) / r : 0;
    }
  }
  return { start, weight, taps };
}

function boxResample(
  src: Float64Array,
  sw: number,
  sh: number,
  rx: number,
  ry: number,
  dw: number,
  dh: number,
): Float64Array {
  const hx = boxTable(sw, rx, dw);
  const tmp = new Float64Array(dw * sh);
  for (let y = 0; y < sh; y++) {
    const so = y * sw;
    const o = y * dw;
    for (let i = 0; i < dw; i++) {
      let s = 0;
      const i0 = so + hx.start[i];
      const wo = i * hx.taps;
      for (let t = 0; t < hx.taps; t++) {
        const wt = hx.weight[wo + t];
        if (wt !== 0) s += wt * src[i0 + t];
      }
      tmp[o + i] = s;
    }
  }
  const vy = boxTable(sh, ry, dh);
  const out = new Float64Array(dw * dh);
  for (let j = 0; j < dh; j++) {
    const o = j * dw;
    for (let t = 0; t < vy.taps; t++) {
      const wt = vy.weight[j * vy.taps + t];
      if (wt === 0) continue;
      const so = (vy.start[j] + t) * dw;
      for (let x = 0; x < dw; x++) out[o + x] += wt * tmp[so + x];
    }
  }
  return out;
}

function coarseResidual(c: Float64Array, w: number, h: number): void {
  const K1 = 0.1065;
  const K0 = 1 - 2 * K1;
  const tmp = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    tmp[o] = (K0 + K1) * c[o] + K1 * c[o + 1];
    for (let x = 1; x < w - 1; x++) tmp[o + x] = K0 * c[o + x] + K1 * (c[o + x - 1] + c[o + x + 1]);
    tmp[o + w - 1] = (K0 + K1) * c[o + w - 1] + K1 * c[o + w - 2];
  }
  let mean = 0;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    const up = Math.max(0, y - 1) * w;
    const dn = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const v = c[o + x] - (K0 * tmp[o + x] + K1 * (tmp[up + x] + tmp[dn + x]));
      const r = v > CLIP4 ? CLIP4 : v < -CLIP4 ? -CLIP4 : v;
      c[o + x] = r;
      mean += r;
    }
  }
  mean /= w * h;
  const col = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let m = 0;
    for (let x = 0; x < w; x++) m += c[o + x];
    m /= w;
    for (let x = 0; x < w; x++) {
      c[o + x] -= m;
      col[x] += c[o + x];
    }
  }
  for (let x = 0; x < w; x++) col[x] /= h;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) c[o + x] -= col[x];
  }
}

function place(
  res: ArrayLike<number>,
  rw: number,
  rh: number,
  p: Prepared,
  px: number,
  py: number,
): { x: number; y: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let x = px - N1 * Math.ceil((px + rw) / N1); x < p.w0; x += N1) if (x > -rw) xs.push(x);
  for (let y = py - N1 * Math.ceil((py + rh) / N1); y < p.h0; y += N1) if (y > -rh) ys.push(y);
  let best = { x: px, y: py };
  let top = -Infinity;
  if (xs.length * ys.length <= 1) return xs.length && ys.length ? { x: xs[0], y: ys[0] } : best;
  for (const oy of ys) {
    for (const ox of xs) {
      const x0 = Math.max(0, -ox);
      const x1 = Math.min(rw, p.w0 - ox);
      const y0 = Math.max(0, -oy);
      const y1 = Math.min(rh, p.h0 - oy);
      let s = 0;
      for (let y = y0; y < y1; y++) {
        const ro = y * rw;
        const to = (y + oy) * p.w0 + ox;
        for (let x = x0; x < x1; x++) s += res[ro + x] * p.tpl[to + x];
      }
      if (s > top) {
        top = s;
        best = { x: ox, y: oy };
      }
    }
  }
  return best;
}

const levelOf = (z: number): LockTrace['level'] =>
  z >= LOCK_LEVELS.definitive
    ? 'definitive'
    : z >= LOCK_LEVELS.strong
      ? 'strong'
      : z >= LOCK_LEVELS.match
        ? 'match'
        : 'none';

export interface LatticeScale {
  sx: number;
  sy: number;
}

const HINT_MISMATCH = 0.006;

const HINT_STEP = 0.0025;

const HINT_REFINE_MIN = 5.5;

const HINT_SAME = 0.004;
const HINT_MIN = 0.5;
const HINT_MAX = 2.2;

export function pixelLockAtScales(
  luma: Float64Array,
  w: number,
  h: number,
  keys: readonly CanvasKey[],
  hints: readonly LatticeScale[],
  stats?: Record<string, number>,
): LockTrace[] {
  const use = keys.filter((k) => k.native && k.data.length === k.size * k.size);
  const out: LockTrace[] = use.map((k) => ({
    key: k.id,
    level: 'none',
    z: 0,
    scale: 1,
    x: 0,
    y: 0,
    frame: [0, 0],
    image: [0, 0],
    tried: 0,
  }));
  if (use.length === 0 || hints.length === 0 || Math.min(w, h) < LOCK_MIN_SIDE) return out;
  const preps = use.map(prepare);
  const b1 = buffersOf(N1);

  const distinct: LatticeScale[] = [];
  for (const c of hints) {
    if (
      distinct.every(
        (d) =>
          Math.abs(Math.log(d.sx / c.sx)) > HINT_SAME ||
          Math.abs(Math.log(d.sy / c.sy)) > HINT_SAME,
      )
    )
      distinct.push(c);
  }

  const evaluate = (s: number, list: readonly number[]) => {
    const rw = Math.max(8, Math.round(w / s));
    const rh = Math.max(8, Math.round(h / s));
    const res = planeResidual(resizePlane(luma, w, h, rw, rh), rw, rh).clipped;
    fold(res, rw, rh, b1.fre, N1);
    forward(N1, b1.fre, b1.fim);
    if (stats) stats.hintScales = (stats.hintScales ?? 0) + 1;
    const peaks: Peak[] = [];
    for (let j = 0; j + 1 < list.length; j += 2) {
      const a = preps[list[j]];
      const b = preps[list[j + 1]];
      peaks.push(...correlatePair(N1, a.fullRe, a.fullIm, b.fullRe, b.fullIm));
    }
    if (list.length % 2) {
      const a = preps[list[list.length - 1]];
      peaks.push(correlate(N1, a.fullRe, a.fullIm));
    }
    peaks.forEach((pk, j) => {
      const i = list[j];
      const t = out[i];
      t.tried += N1 * N1;
      if (pk.z <= t.z) return;
      const p = preps[i];
      const at = place(res, rw, rh, p, pk.x, pk.y);
      const x0 = Math.max(0, at.x);
      const x1 = Math.min(p.w0, at.x + rw);
      const y0 = Math.max(0, at.y);
      const y1 = Math.min(p.h0, at.y + rh);
      t.z = pk.z;
      t.scale = s;
      t.x = at.x;
      t.y = at.y;
      t.frame = [Math.max(0, x1 - x0) / p.w0, Math.max(0, y1 - y0) / p.h0];
      t.image = [Math.max(0, x1 - x0) / rw, Math.max(0, y1 - y0) / rh];
      t.level = levelOf(pk.z);
    });
  };

  const jobs = new Map<number, { s: number; keys: number[] }>();
  use.forEach((k, i) => {
    const [w0, h0] = k.native!;
    const rx = w0 / (16 * Math.floor(w0 / 16));
    const ry = h0 / (16 * Math.floor(h0 / 16));
    for (const hint of distinct) {
      const ax = hint.sx / rx;
      const ay = hint.sy / ry;
      if (Math.abs(Math.log(ax / ay)) > HINT_MISMATCH) continue;
      const s = Math.sqrt(ax * ay);

      if (s < HINT_MIN || s > HINT_MAX || Math.abs(Math.log(s)) < 0.004) continue;

      if ((w / s) * (h / s) > AREA_MAX * N1 * N1 || Math.min(w, h) / s < MIN_NATIVE) continue;
      const id = Math.round(Math.log(s) / 0.0005);
      const job = jobs.get(id) ?? { s, keys: [] };
      if (!job.keys.includes(i)) job.keys.push(i);
      jobs.set(id, job);
    }
  });
  for (const job of jobs.values()) {
    evaluate(job.s, job.keys);

    const promising = job.keys.filter(
      (i) => out[i].z >= HINT_REFINE_MIN && Math.abs(Math.log(out[i].scale / job.s)) < 1e-9,
    );
    if (promising.length === 0) continue;
    for (const d of [-HINT_STEP, HINT_STEP]) evaluate(job.s * (1 + d), promising);
  }
  return out;
}

const ANGLE_MAX = (10.2 * Math.PI) / 180;
const ANGLE_STEP = (0.3 * Math.PI) / 180;
const ANGLE_MIN = (0.2 * Math.PI) / 180;

const ANGLE_SEEDS = 3;
const ANGLE_SEED_MIN = 5.6;
const ANGLE_CANDIDATES = 2;

export const ANGLE_MIN_Z = 7;

export interface LockAngle {
  theta: number;

  z: number;

  key: string;
}

export function pixelLockAngles(
  luma: Float64Array,
  w: number,
  h: number,
  keys: readonly CanvasKey[],
  force = false,
  stats?: Record<string, number>,
): LockAngle[] {
  const now = () => (stats ? performance.now() : 0);
  const add = (name: string, t0: number) => {
    if (stats) stats[name] = (stats[name] ?? 0) + performance.now() - t0;
  };
  const use = keys.filter(
    (k) => k.native && !k.lockNativeOnly && k.data.length === k.size * k.size,
  );
  const fw = Math.floor(w / DEC);
  const fh = Math.floor(h / DEC);
  if (use.length === 0 || w * h > LOCK_NATIVE_MAX_AREA || fw < 64 || fh < 64) return [];
  const preps = use.map(prepare);

  const whole = boxResample(luma, w, h, DEC, DEC, fw, fh);
  const tw = Math.min(fw, N4);
  const th = Math.min(fh, N4);
  const x0 = (fw - tw) >> 1;
  const y0 = (fh - th) >> 1;
  const c0 = new Float64Array(tw * th);
  let mean = 0;
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const v = whole[(y0 + y) * fw + x0 + x];
      c0[y * tw + x] = v;
      mean += v;
    }
  }
  mean /= c0.length;
  const b4 = buffersOf(N4);
  const n = Math.round(ANGLE_MAX / ANGLE_STEP);
  const zs = new Float64Array(2 * n + 1);
  const ks = new Int32Array(2 * n + 1);
  const done = new Uint8Array(2 * n + 1);
  const evaluate = (i: number): void => {
    if (i < 0 || i > 2 * n || done[i]) return;
    done[i] = 1;
    const theta = (i - n) * ANGLE_STEP;
    if (Math.abs(theta) < ANGLE_MIN) return;
    let t0 = now();
    const c = rotatePlane(c0, tw, th, theta, mean);
    add('rotate', t0);
    t0 = now();
    coarseResidual(c, tw, th);
    add('feature', t0);
    t0 = now();
    fold(c, tw, th, b4.fre, N4);
    forward(N4, b4.fre, b4.fim, th);
    add('forward', t0);
    t0 = now();
    const peaks: Peak[] = [];
    for (let j = 0; j + 1 < use.length; j += 2)
      peaks.push(
        ...correlatePair(
          N4,
          preps[j].decRe,
          preps[j].decIm,
          preps[j + 1].decRe,
          preps[j + 1].decIm,
        ),
      );
    if (use.length % 2)
      peaks.push(correlate(N4, preps[use.length - 1].decRe, preps[use.length - 1].decIm));
    add('correlate', t0);
    peaks.forEach((pk, j) => {
      if (pk.z > zs[i]) {
        zs[i] = pk.z;
        ks[i] = j;
      }
    });
  };

  for (let i = n % 2; i <= 2 * n; i += force ? 1 : 2) evaluate(i);
  if (force) for (let i = 0; i <= 2 * n; i++) evaluate(i);

  const seeds = Array.from({ length: 2 * n + 1 }, (_, i) => i)
    .filter((i) => zs[i] >= ANGLE_SEED_MIN)
    .sort((a, b) => zs[b] - zs[a])
    .slice(0, ANGLE_SEEDS);
  for (const i of seeds) {
    evaluate(i - 1);
    evaluate(i + 1);
  }
  if (stats) for (let i = 0; i <= 2 * n; i++) stats[`z${i - n}`] = zs[i];

  const seen = Array.from(zs)
    .filter((z) => z > 0)
    .sort((a, b) => a - b);
  const floor = seen.length ? seen[seen.length >> 1] : 0;
  const tops: LockAngle[] = [];
  for (let i = 0; i <= 2 * n; i++) {
    const z = zs[i];
    const lo = i > 0 ? zs[i - 1] : 0;
    const hi = i < 2 * n ? zs[i + 1] : 0;
    if (z <= 0 || z < lo || z < hi || (z < ANGLE_MIN_Z && !force)) continue;
    const level = floor + (z - floor) / 2;
    let sum = z - floor;
    let moment = 0;
    for (const dir of [-1, 1]) {
      for (let j = i + dir; j >= 0 && j <= 2 * n && zs[j] >= level; j += dir) {
        sum += zs[j] - floor;
        moment += (j - i) * (zs[j] - floor);
      }
    }
    tops.push({
      theta: (i - n + (sum > 0 ? moment / sum : 0)) * ANGLE_STEP,
      z,
      key: use[ks[i]].id,
    });
  }
  tops.sort((a, b) => b.z - a.z);
  return tops.slice(0, force ? 5 : ANGLE_CANDIDATES);
}

export function pixelLockSearch(
  luma: Float64Array,
  w: number,
  h: number,
  keys: readonly CanvasKey[],
  force = false,
  stats?: Record<string, number>,
  nativeOnly = false,
): LockTrace[] {
  const now = () => (stats ? performance.now() : 0);
  const add = (name: string, t0: number) => {
    if (stats) stats[name] = (stats[name] ?? 0) + performance.now() - t0;
  };
  const use = keys.filter((k) => k.native && k.data.length === k.size * k.size);
  if (use.length === 0 || Math.min(w, h) < LOCK_MIN_SIDE) return [];
  const preps = use.map(prepare);
  const out: LockTrace[] = use.map((k) => ({
    key: k.id,
    level: 'none',
    z: 0,
    scale: 1,
    x: 0,
    y: 0,
    frame: [0, 0],
    image: [0, 0],
    tried: 0,
  }));
  const b1 = buffersOf(N1);

  const full = (s: number): { res: Float32Array; rw: number; rh: number } => {
    const rw = Math.max(8, Math.round(w / s));
    const rh = Math.max(8, Math.round(h / s));
    const res = planeResidual(
      rw === w && rh === h ? luma : resizePlane(luma, w, h, rw, rh),
      rw,
      rh,
    ).clipped;
    fold(res, rw, rh, b1.fre, N1);
    forward(N1, b1.fre, b1.fim);
    return { res, rw, rh };
  };
  const finish = (
    i: number,
    s: number,
    f: { res: Float32Array; rw: number; rh: number },
    pk: Peak,
  ): void => {
    const p = preps[i];
    const at = place(f.res, f.rw, f.rh, p, pk.x, pk.y);
    const x0 = Math.max(0, at.x);
    const x1 = Math.min(p.w0, at.x + f.rw);
    const y0 = Math.max(0, at.y);
    const y1 = Math.min(p.h0, at.y + f.rh);
    const t = out[i];
    t.z = pk.z;
    t.scale = s;
    t.x = at.x;
    t.y = at.y;
    t.frame = [Math.max(0, x1 - x0) / p.w0, Math.max(0, y1 - y0) / p.h0];
    t.image = [Math.max(0, x1 - x0) / f.rw, Math.max(0, y1 - y0) / f.rh];
    t.level = levelOf(pk.z);
  };

  const area = w * h;
  const tStage1 = now();
  if (area <= AREA_MAX * N1 * N1 && Math.min(w, h) >= MIN_NATIVE) {
    const f = full(1);
    add('stage1-feature', tStage1);
    let found = false;

    const peaks: Peak[] = [];
    for (let j = 0; j + 1 < use.length; j += 2)
      peaks.push(
        ...correlatePair(
          N1,
          preps[j].fullRe,
          preps[j].fullIm,
          preps[j + 1].fullRe,
          preps[j + 1].fullIm,
        ),
      );
    if (use.length % 2)
      peaks.push(correlate(N1, preps[use.length - 1].fullRe, preps[use.length - 1].fullIm));
    peaks.forEach((pk, i) => {
      out[i].native = pk.z;
      out[i].tried += N1 * N1;
      if (pk.z >= LOCK_LEVELS.match || (force && pk.z > out[i].z)) finish(i, 1, f, pk);
      if (pk.z >= LOCK_LEVELS.match) found = true;
    });
    add('stage1', tStage1);
    if (found && !force) return out;
  }

  const wide = use.map((_, i) => i).filter((i) => !use[i].lockNativeOnly);
  if (wide.length === 0 || nativeOnly) return out;
  const sLo = Math.max(S_MIN, Math.sqrt(area / (AREA_MAX * N1 * N1)));
  const sHi = Math.min(S_MAX, Math.min(w, h) / MIN_NATIVE);
  const levels: { data: Float64Array; w: number; h: number }[] = [{ data: luma, w, h }];
  const levelFor = (j: number) => {
    while (levels.length <= j) {
      const prev = levels[levels.length - 1];
      const lw = Math.ceil(prev.w / 2);
      const lh = Math.ceil(prev.h / 2);
      levels.push({ data: resizePlane(prev.data, prev.w, prev.h, lw, lh), w: lw, h: lh });
    }
    return levels[j];
  };
  const b4 = buffersOf(N4);

  const cands: { z: number; s: number }[][] = use.map(() => []);
  const offer = (i: number, z: number, s: number) => {
    const list = cands[i];
    const near = list.find((c) => Math.abs(c.s / s - 1) < 0.02);
    if (near) {
      if (z > near.z) {
        near.z = z;
        near.s = s;
      }
    } else {
      list.push({ z, s });
    }
    list.sort((a, b) => b.z - a.z);
    if (list.length > 2) list.length = 2;
  };
  for (let s = sLo; s <= sHi; s *= S_STEP) {
    const tw = Math.floor(w / (DEC * s));
    const th = Math.floor(h / (DEC * s));
    if (tw < 16 || th < 16) break;
    const lv = levelFor(Math.max(0, Math.min(2, Math.floor(Math.log2(DEC * s)))));

    const rx = (DEC * s * lv.w) / w;
    const ry = (DEC * s * lv.h) / h;
    let t0 = now();
    const c = boxResample(lv.data, lv.w, lv.h, rx, ry, tw, th);
    add('resample', t0);
    t0 = now();
    coarseResidual(c, tw, th);
    add('feature', t0);
    t0 = now();
    fold(c, tw, th, b4.fre, N4);
    forward(N4, b4.fre, b4.fim, th);
    add('forward', t0);
    t0 = now();
    let sure = false;
    const peaks: Peak[] = [];
    for (let j = 0; j + 1 < wide.length; j += 2)
      peaks.push(
        ...correlatePair(
          N4,
          preps[wide[j]].decRe,
          preps[wide[j]].decIm,
          preps[wide[j + 1]].decRe,
          preps[wide[j + 1]].decIm,
        ),
      );
    if (wide.length % 2)
      peaks.push(
        correlate(N4, preps[wide[wide.length - 1]].decRe, preps[wide[wide.length - 1]].decIm),
      );
    peaks.forEach((pk, j) => {
      const i = wide[j];
      out[i].tried += N4 * N4;
      offer(i, pk.z, s);
      if (cands[i][0].z >= COARSE_SURE && s > cands[i][0].s * 1.02) sure = true;
    });
    add('correlate', t0);
    if (stats) stats.scales = (stats.scales ?? 0) + 1;
    if (sure && !force) break;
  }

  use.forEach((_, i) => {
    if (!cands[i].length) return;
    out[i].coarse = cands[i][0].z;
    out[i].coarseScale = cands[i][0].s;
    for (const cand of cands[i]) {
      if (cand.z < COARSE_MIN && !force) break;
      let top:
        { s: number; f: { res: Float32Array; rw: number; rh: number }; pk: Peak } | undefined;
      const tryScale = (s: number) => {
        const f = full(s);
        const pk = correlate(N1, preps[i].fullRe, preps[i].fullIm);
        out[i].tried += N1 * N1;
        if (!top || pk.z > top.pk.z) top = { s, f, pk };
      };
      for (const d of [0, -REFINE_WIDE, REFINE_WIDE]) tryScale(cand.s * (1 + d));
      const mid = top!.s;
      for (const d of [-REFINE_FINE, REFINE_FINE]) tryScale(mid * (1 + d));
      if (top && (top.pk.z >= LOCK_LEVELS.match || (force && top.pk.z > out[i].z))) {
        finish(i, top.s, top.f, top.pk);
        out[i].coarse = cand.z;
        out[i].coarseScale = cand.s;
      }
      if (top && top.pk.z >= LOCK_LEVELS.match) break;
      if (force) break;
    }
  });
  return out;
}
