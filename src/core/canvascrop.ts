import type { CanvasKey } from './canvaskey';
import { NULL_SD, planeResidual, resizePlane } from './canvaskey';
import { fft1d, fft2dRect } from './fft';
import { upperTail } from './phasetest';

export interface CropCarrier {
  fx: number;
  fy: number;

  re: number;
  im: number;
}

export interface CropKey {
  size: number;

  frame: number;
  carriers: CropCarrier[];

  data: Int8Array;
}

const MAGIC = 'AICROP1\n';

export function decodeCropKey(bytes: Uint8Array): CropKey {
  if (new TextDecoder().decode(bytes.subarray(0, MAGIC.length)) !== MAGIC)
    throw new Error('切り抜き照合用のデータではありません');
  const end = bytes.indexOf(10, MAGIC.length);
  if (end < 0 || end > 65536) throw new Error('切り抜き照合用のデータのヘッダが壊れています');
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(MAGIC.length, end))) as {
    size?: number;
    frame?: number;
    carriers?: unknown;
  };
  const { size, frame } = head;
  if (
    !Number.isInteger(size) ||
    !Number.isInteger(frame) ||
    frame !== size! * 2 ||
    size! < 128 ||
    size! > 2048
  )
    throw new Error('切り抜き照合用のデータの大きさが不正です');
  const n = size! * size!;
  const body = bytes.subarray(end + 1);
  if (body.length !== Math.ceil(n / 2)) throw new Error('切り抜き照合用のデータの長さが合いません');
  const data = new Int8Array(n);
  const signed = (v: number) => (v > 7 ? v - 16 : v);
  for (let i = 0; i < n; i += 2) {
    data[i] = signed(body[i >> 1] >> 4);
    if (i + 1 < n) data[i + 1] = signed(body[i >> 1] & 15);
  }
  const carriers: CropCarrier[] = [];
  if (Array.isArray(head.carriers)) {
    for (const c of head.carriers) {
      if (
        !Array.isArray(c) ||
        c.length !== 4 ||
        !c.every((v) => typeof v === 'number' && Number.isFinite(v))
      )
        continue;
      const [fx, fy, re, im] = c as number[];
      if (Number.isInteger(fx) && Number.isInteger(fy) && fy > 0 && Math.hypot(re, im) > 0)
        carriers.push({ fx, fy, re, im });
    }
  }
  if (carriers.length < 4) throw new Error('切り抜き照合用のデータに搬送波がありません');
  return { size: size!, frame: frame!, carriers, data };
}

const DEC = 16;

const NP1 = 4096;

const S_MIN = 0.45;
const S_MAX = 1.33;
const SX_STEP = 0.02;
const SY_STEP = 0.0005;

const CAP1 = 25;

const CAP2 = 6;

const NF = 1024;

const SX_FINE_RANGE = 0.012;
const SX_FINE_STEP = 0.002;
const BLOCK = 16;

const COMB_PER_CARRIER = 50 / 7;
const MIRROR_MAX = 0.2;
const COHERENCE_MIN = 0.9;
const CARRIER_MIN = 9;
export const CROP_LEVELS = { match: 6.5, strong: 8, definitive: 10 } as const;

const COMB_JOINT = 28;
export const JOINT = {
  carrier: 8,
  coherence: 0.8,
  mirror: 0.5,
  chance: 0.02,
  carrierChance: 0.001,
} as const;

interface Prepared {
  n: number;
  fx: Int32Array;
  fy: Int32Array;

  ur: Float64Array;
  ui: Float64Array;

  amp: Float64Array;
  wn: Float64Array;

  us: number[];

  A: number;
  B: number;
  D: number;
  maxFx: number;
  maxFy: number;
  bbRe?: Float64Array;
  bbIm?: Float64Array;
}

const prepared = new WeakMap<CropKey, Prepared | null>();

const gcd = (a: number, b: number): number => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
};

function egcd(a: number, b: number): [number, number, number] {
  let [r0, r1, s0, s1, t0, t1] = [a, b, 1, 0, 0, 1];
  while (r1 !== 0) {
    const q = Math.trunc(r0 / r1);
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return r0 < 0 ? [-r0, -s0, -t0] : [r0, s0, t0];
}

function prepare(crop: CropKey): Prepared | null {
  const hit = prepared.get(crop);
  if (hit !== undefined) return hit;
  const n = crop.carriers.length;
  const fx = Int32Array.from(crop.carriers, (c) => c.fx);
  const fy = Int32Array.from(crop.carriers, (c) => c.fy);
  const mag = crop.carriers.map((c) => Math.hypot(c.re, c.im));
  const top = Math.max(...mag);
  const amp = Float64Array.from(mag, (m) => m / top);
  const norm = Math.sqrt(amp.reduce((a, v) => a + v * v, 0));

  let A = 0;
  let B = 0;
  let D = 0;
  for (let k = 0; k < n; k++) {
    const x = fx[k];
    const y = fy[k];
    if (x === 0) {
      D = gcd(D, y);
    } else if (A === 0) {
      [A, B] = x > 0 ? [x, y] : [-x, -y];
    } else {
      const [g, s, t] = egcd(A, x);
      D = gcd(D, (x * B - A * y) / g);
      B = s * B + t * y;
      A = g;
    }
    if (D > 0) B = ((B % D) + D) % D;
  }
  const out: Prepared | null =
    A > 0 && D > 0
      ? {
          n,
          fx,
          fy,
          ur: Float64Array.from(crop.carriers, (c, k) => c.re / mag[k]),
          ui: Float64Array.from(crop.carriers, (c, k) => c.im / mag[k]),
          amp,
          wn: amp.map((v) => v / norm),
          us: [...new Set(Array.from(fx, (v) => Math.abs(v)))].sort((a, b) => a - b),
          A,
          B,
          D,
          maxFx: Math.max(...Array.from(fx, (v) => Math.abs(v)), 1),
          maxFy: Math.max(...fy),
        }
      : null;
  prepared.set(crop, out);
  return out;
}

export class Fft2d {
  private readonly rev: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly tr: Float64Array;
  private readonly ti: Float64Array;

  constructor(readonly n: number) {
    this.rev = new Uint32Array(n);
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      this.rev[i] = j;
    }
    this.cos = new Float64Array(n >> 1);
    this.sin = new Float64Array(n >> 1);
    for (let k = 0; k < n >> 1; k++) {
      this.cos[k] = Math.cos((2 * Math.PI * k) / n);
      this.sin[k] = -Math.sin((2 * Math.PI * k) / n);
    }
    this.tr = new Float64Array(n);
    this.ti = new Float64Array(n);
  }

  private line(re: Float64Array, im: Float64Array, off: number): void {
    const { n, rev, cos, sin } = this;
    for (let i = 1; i < n; i++) {
      const j = rev[i];
      if (i < j) {
        const a = off + i;
        const b = off + j;
        const xr = re[a];
        re[a] = re[b];
        re[b] = xr;
        const xi = im[a];
        im[a] = im[b];
        im[b] = xi;
      }
    }
    const end = off + n;
    for (let a = off; a < end; a += 2) {
      const xr = re[a + 1];
      const xi = im[a + 1];
      re[a + 1] = re[a] - xr;
      im[a + 1] = im[a] - xi;
      re[a] += xr;
      im[a] += xi;
    }
    for (let a = off; a < end; a += 4) {
      let xr = re[a + 2];
      let xi = im[a + 2];
      re[a + 2] = re[a] - xr;
      im[a + 2] = im[a] - xi;
      re[a] += xr;
      im[a] += xi;
      xr = im[a + 3];
      xi = -re[a + 3];
      re[a + 3] = re[a + 1] - xr;
      im[a + 3] = im[a + 1] - xi;
      re[a + 1] += xr;
      im[a + 1] += xi;
    }
    for (let len = 8; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let i = off; i < end; i += len) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const wr = cos[t];
          const wi = sin[t];
          const a = i + k;
          const b = a + half;
          const br = re[b];
          const bi = im[b];
          const xr = br * wr - bi * wi;
          const xi = br * wi + bi * wr;
          const ar = re[a];
          const ai = im[a];
          re[b] = ar - xr;
          im[b] = ai - xi;
          re[a] = ar + xr;
          im[a] = ai + xi;
        }
      }
    }
  }

  rows(re: Float64Array, im: Float64Array, count = this.n): void {
    for (let y = 0; y < count; y++) this.line(re, im, y * this.n);
  }

  cols(re: Float64Array, im: Float64Array, count = this.n, pick?: Uint8Array): void {
    const { n, tr, ti } = this;
    for (let x = 0; x < count; x++) {
      if (pick && !pick[x]) continue;
      for (let y = 0; y < n; y++) {
        tr[y] = re[y * n + x];
        ti[y] = im[y * n + x];
      }
      this.line(tr, ti, 0);
      for (let y = 0; y < n; y++) {
        re[y * n + x] = tr[y];
        im[y * n + x] = ti[y];
      }
    }
  }
}

let fftCache: Fft2d | undefined;
const fft2d = (): Fft2d => (fftCache ??= new Fft2d(NF));

function keySpectrum(crop: CropKey, P: Prepared): { re: Float64Array; im: Float64Array } {
  if (!P.bbRe || !P.bbIm) {
    const H = crop.size;
    const re = new Float64Array(NF * NF);
    const im = new Float64Array(NF * NF);
    for (let y = 0; y < H; y++) for (let x = 0; x < H; x++) re[y * NF + x] = crop.data[y * H + x];

    fft2d().cols(re, im, H);
    fft2d().rows(re, im);
    P.bbRe = re;
    P.bbIm = im;
  }
  return { re: P.bbRe, im: P.bbIm };
}

export interface CombPeak {
  sx: number;
  sy: number;

  t: number;
}

function comb(rd: Float32Array, C: number, NC: number, P: Prepared): CombPeak {
  const nsx = Math.floor((S_MAX - S_MIN) / SX_STEP + 1e-9) + 1;
  const nsy = Math.floor((S_MAX - S_MIN) / SY_STEP + 1e-9) + 1;
  const re = new Float64Array(NP1);
  const im = new Float64Array(NP1);
  const pw = new Float64Array(NP1);
  const NB = NP1 >> 6;
  const med = new Float64Array(NB);
  const noise = new Float64Array(NB);
  const tmp = new Float64Array(64);
  const row = new Float32Array(nsy);
  const soft = new Float32Array(nsy);
  const cosT = new Float64Array(NC);
  const sinT = new Float64Array(NC);
  let best: CombPeak = { sx: 1, sy: 1, t: 0 };
  let bestScore = 0;
  for (let i = 0; i < nsx; i++) {
    const sx = S_MIN + i * SX_STEP;
    row.fill(0);
    soft.fill(0);
    for (const u0 of P.us) {
      for (let j = 0; j < NC; j++) {
        const th = (2 * Math.PI * u0 * sx * (j * DEC + (DEC - 1) / 2)) / C;
        cosT[j] = Math.cos(th);
        sinT[j] = Math.sin(th);
      }
      re.fill(0);
      im.fill(0);
      for (let y = 0; y < C; y++) {
        let a = 0;
        let b = 0;
        const off = y * NC;
        for (let j = 0; j < NC; j++) {
          const v = rd[off + j];
          a += v * cosT[j];
          b -= v * sinT[j];
        }
        re[y] = a;
        im[y] = b;
      }

      fft1d(re, im, 0, NP1, 1);
      for (let k = 0; k < NP1; k++) pw[k] = re[k] * re[k] + im[k] * im[k];

      for (let b = 0; b < NB; b++) {
        tmp.set(pw.subarray(b * 64, b * 64 + 64));
        tmp.sort();
        med[b] = (tmp[31] + tmp[32]) / 2 / Math.LN2;
      }
      for (let b = 0; b < NB; b++) {
        const p = med[(b + NB - 1) % NB];
        const q = med[b];
        const r = med[(b + 1) % NB];
        noise[b] = Math.max(Math.min(p, q), Math.min(Math.max(p, q), r));
      }
      for (let k = 0; k < P.n; k++) {
        if (Math.abs(P.fx[k]) !== u0) continue;

        const neg = P.fx[k] < 0;
        const f = (P.fy[k] * NP1) / C;
        for (let j = 0; j < nsy; j++) {
          let idx = Math.round(f * (S_MIN + j * SY_STEP)) & (NP1 - 1);
          if (neg) idx = (NP1 - idx) & (NP1 - 1);
          const nz = noise[idx >> 6];
          if (nz > 0) {
            const ratio = pw[idx] / nz;
            row[j] += Math.min(ratio, CAP1);
            soft[j] += Math.log1p(ratio);
          }
        }
      }
    }

    for (let j = 0; j < nsy; j++) {
      const score = row[j] + 0.5 * soft[j];
      if (score > bestScore) {
        bestScore = score;
        best = { sx, sy: S_MIN + j * SY_STEP, t: row[j] };
      }
    }
  }
  return best;
}

const TILT_MAX = (15 * Math.PI) / 180;
const TILT_STEP = (0.15 * Math.PI) / 180;

const TILT_DEC = 8;

export const TILT_MIN_ANGLE = (0.2 * Math.PI) / 180;

const TILT_NY = 4096;
const TILT_NX = 512;

const TILT_SX_STEP = 0.05;
const TILT_SY_STEP = 0.002;

const TILT_FINE = {
  theta: (0.2 * Math.PI) / 180,
  thetaStep: (0.01 * Math.PI) / 180,
  sx: 0.06,
  sxStep: 0.005,
  sy: 0.004,
  syStep: 0.0002,
} as const;

const TILT_SEEN = 6;
const TILT_SEEN_MIN = 3;

export const TILT_MIN = 50;

export interface TiltFit {
  theta: number;

  sx: number;
  sy: number;

  t: number;

  used: number;

  ok: boolean;

  rawTheta: number;
}

export function carrierTilt(
  res: Int8Array,
  key: CanvasKey,
  aspect: number,
  force = false,
): TiltFit | undefined {
  const crop = key.crop;
  if (!crop || crop.frame !== key.size || res.length !== key.size * key.size) return undefined;
  const P = prepare(crop);
  if (!P) return undefined;
  const C = key.size;
  const NC = Math.floor(C / TILT_DEC);
  const NX = TILT_NX;
  const NY = TILT_NY;
  if (NC > NX || C > NY || !(aspect > 0)) return undefined;
  const re = new Float64Array(NY * NX);
  const im = new Float64Array(NY * NX);
  for (let y = 0; y < C; y++) {
    for (let j = 0; j < NC; j++) {
      let v = 0;
      const off = y * C + j * TILT_DEC;
      for (let x = 0; x < TILT_DEC; x++) v += res[off + x];
      re[y * NX + j] = v / TILT_DEC;
    }
  }
  fft2dRect(re, im, NX, NY, C);
  const binX = C / (NX * TILT_DEC);
  const binY = C / NY;
  const nyq = C / (2 * TILT_DEC) - 1;

  let fyMax = 0;
  for (let k = 0; k < P.n; k++)
    fyMax = Math.max(fyMax, (P.fy[k] + (Math.sin(TILT_MAX) / aspect) * Math.abs(P.fx[k])) * S_MAX);
  const HY = Math.min(NY / 2 + 1, Math.ceil(fyMax / binY) + 4);
  const pw = new Float32Array(HY * NX);
  for (let i = 0; i < HY * NX; i++) pw[i] = re[i] * re[i] + im[i] * im[i];

  const BY = 64;
  const BX = 32;
  const nby = Math.ceil(HY / BY);
  const nbx = NX / BX;
  const noise = new Float32Array(nby * nbx);
  const buf = new Float32Array(BY * BX);
  for (let by = 0; by < nby; by++) {
    for (let bx = 0; bx < nbx; bx++) {
      let n = 0;
      for (let y = by * BY; y < Math.min(HY, (by + 1) * BY); y++)
        for (let x = bx * BX; x < (bx + 1) * BX; x++) buf[n++] = pw[y * NX + x];
      const part = buf.subarray(0, n).sort();
      noise[by * nbx + bx] = part[n >> 1] / Math.LN2;
    }
  }
  const noiseAt = (ky: number, kx: number) =>
    noise[Math.min(nby - 1, Math.floor(ky / BY)) * nbx + Math.floor((((kx % NX) + NX) % NX) / BX)];

  const ratio = new Float32Array(HY * NX);
  for (let y = 0; y < HY; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(HY - 1, y + 1);
    for (let x = 0; x < NX; x++) {
      const xl = (x + NX - 1) % NX;
      const xr = (x + 1) % NX;
      let m = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const o = yy * NX;
        m = Math.max(m, pw[o + xl], pw[o + x], pw[o + xr]);
      }
      const nz = noiseAt(y, x);
      ratio[y * NX + x] = nz > 0 ? Math.log1p(m / nz) : 0;
    }
  }
  const capped = Math.log1p(CAP1);

  let best = { score: 0, t: 0, theta: 0, sx: 1, sy: 1 };

  const step = TILT_STEP / Math.max(1, aspect);
  const nth = Math.round(TILT_MAX / step);
  const nsx = Math.floor((S_MAX - S_MIN) / TILT_SX_STEP + 1e-9) + 1;
  const nsy = Math.floor((S_MAX - S_MIN) / TILT_SY_STEP + 1e-9) + 1;
  const ax = new Float64Array(P.n);
  const bx = new Float64Array(P.n);
  const dy = new Float64Array(P.n);
  const ey = new Float64Array(P.n);
  const x0 = new Float64Array(P.n);
  const xs = new Float64Array(P.n);
  const y0 = new Float64Array(P.n);
  const ys = new Float64Array(P.n);
  const WRAP = 4 * NX;
  const coef = (th: number) => {
    const c = Math.cos(th);
    const sn = Math.sin(th);
    for (let k = 0; k < P.n; k++) {
      ax[k] = (c * P.fx[k]) / binX;
      bx[k] = (aspect * sn * P.fy[k]) / binX;
      dy[k] = ((sn / aspect) * P.fx[k]) / binY;
      ey[k] = (c * P.fy[k]) / binY;
    }
  };
  const kxMax = nyq / binX;
  for (let it = -nth; it <= nth; it++) {
    const th = it * step;
    if (Math.abs(th) < TILT_MIN_ANGLE) continue;
    coef(th);
    for (let i = 0; i < nsx; i++) {
      const sx = S_MIN + i * TILT_SX_STEP;

      for (let k = 0; k < P.n; k++) {
        x0[k] = ax[k] * sx - bx[k] * S_MIN;
        xs[k] = -bx[k] * TILT_SY_STEP;
        y0[k] = dy[k] * sx + ey[k] * S_MIN;
        ys[k] = ey[k] * TILT_SY_STEP;
      }
      for (let j = 0; j < nsy; j++) {
        let score = 0;
        for (let k = 0; k < P.n; k++) {
          const kx = x0[k] + j * xs[k];
          const ky = y0[k] + j * ys[k];
          if (kx > kxMax || kx < -kxMax || ky < 0 || ky >= HY - 0.5) continue;

          score += ratio[((ky + 0.5) | 0) * NX + (((kx + WRAP + 0.5) | 0) & (NX - 1))];
        }
        if (score > best.score) best = { score, t: 0, theta: th, sx, sy: S_MIN + j * TILT_SY_STEP };
      }
    }
  }

  coef(best.theta);
  for (let k = 0; k < P.n; k++) {
    const kx = ax[k] * best.sx - bx[k] * best.sy;
    const ky = Math.round(dy[k] * best.sx + ey[k] * best.sy);
    if (kx > kxMax || kx < -kxMax || ky < 0 || ky >= HY) continue;
    best.t += Math.expm1(Math.min(capped, ratio[ky * NX + ((Math.round(kx) + NX) % NX)]));
  }
  if (best.t < TILT_MIN && !force) return undefined;

  const sample = (kx: number, ky: number): number => {
    if (kx > kxMax || kx < -kxMax || ky < 0 || ky >= HY - 1) return 0;
    const x0 = Math.floor(kx);
    const y0 = Math.floor(ky);
    const fx = kx - x0;
    const fy = ky - y0;
    const xa = (x0 + NX) % NX;
    const xb = (x0 + 1 + NX) % NX;
    const v =
      (1 - fy) * ((1 - fx) * pw[y0 * NX + xa] + fx * pw[y0 * NX + xb]) +
      fy * ((1 - fx) * pw[(y0 + 1) * NX + xa] + fx * pw[(y0 + 1) * NX + xb]);
    const nz = noiseAt(y0, x0);
    return nz > 0 ? v / nz : 0;
  };
  const F = TILT_FINE;
  let fine = { j: -1, theta: best.theta, sx: best.sx, sy: best.sy };
  const nft = Math.round(F.theta / F.thetaStep);
  const nfx = Math.round(F.sx / F.sxStep);
  const nfy = Math.round(F.sy / F.syStep);
  for (let it = -nft; it <= nft; it++) {
    const th = best.theta + it * F.thetaStep;
    coef(th);
    for (let i = -nfx; i <= nfx; i++) {
      const sx = best.sx + i * F.sxStep;
      for (let j = -nfy; j <= nfy; j++) {
        const sy = best.sy + j * F.syStep;
        let sum = 0;
        for (let k = 0; k < P.n; k++)
          sum += Math.sqrt(sample(ax[k] * sx - bx[k] * sy, dy[k] * sx + ey[k] * sy));
        if (sum > fine.j) fine = { j: sum, theta: th, sx, sy };
      }
    }
  }
  coef(fine.theta);
  let used = 0;
  for (let k = 0; k < P.n; k++)
    if (sample(ax[k] * fine.sx - bx[k] * fine.sy, dy[k] * fine.sx + ey[k] * fine.sy) >= TILT_SEEN)
      used++;
  const ok = best.t >= TILT_MIN && used >= TILT_SEEN_MIN && Math.abs(fine.theta) >= TILT_MIN_ANGLE;
  if (!ok && !force) return undefined;
  return { theta: fine.theta, sx: fine.sx, sy: fine.sy, t: best.t, used, ok, rawTheta: best.theta };
}

export interface CarrierFit {
  sx: number;
  sy: number;

  zc: number;
  zu: number;

  coherence: number;

  mirror: number;

  strong: number;

  a: number;
  b: number;
}

interface Proj {
  re: Float64Array;
  im: Float64Array;
}

function carrierFit(
  rd: Float32Array,
  C: number,
  NC: number,
  P: Prepared,
  peak: CombPeak,
): CarrierFit {
  const cache = new Map<string, Proj>();
  const project = (u: number): Proj => {
    const id = u.toFixed(5);
    let p = cache.get(id);
    if (!p) {
      const cosT = new Float64Array(NC);
      const sinT = new Float64Array(NC);
      for (let j = 0; j < NC; j++) {
        const th = (2 * Math.PI * u * (j * DEC + (DEC - 1) / 2)) / C;
        cosT[j] = Math.cos(th);
        sinT[j] = Math.sin(th);
      }
      p = { re: new Float64Array(C), im: new Float64Array(C) };
      for (let y = 0; y < C; y++) {
        let a = 0;
        let b = 0;
        const off = y * NC;
        for (let j = 0; j < NC; j++) {
          const v = rd[off + j];
          a += v * cosT[j];
          b -= v * sinT[j];
        }
        p.re[y] = a;
        p.im[y] = b;
      }
      cache.set(id, p);
    }
    return p;
  };

  const dtft = (p: Proj, v: number, conj: boolean): [number, number] => {
    const w = (2 * Math.PI * v) / C;
    let a = 0;
    let b = 0;
    const s = conj ? -1 : 1;
    for (let y = 0; y < C; y++) {
      const c = Math.cos(w * y);
      const d = Math.sin(w * y);
      const pi = s * p.im[y];
      a += p.re[y] * c + pi * d;
      b += pi * c - p.re[y] * d;
    }
    return [a, b];
  };
  const n = P.n;
  const rr = new Float64Array(n);
  const ri = new Float64Array(n);
  const values = (sx: number, sy: number) => {
    for (let k = 0; k < n; k++)
      [rr[k], ri[k]] = dtft(project(Math.abs(P.fx[k]) * sx), P.fy[k] * sy, P.fx[k] < 0);
  };

  const noise = new Float64Array(n);
  const measureNoise = (sx: number, sy: number) => {
    const tmp = new Float64Array(26);
    for (let k = 0; k < n; k++) {
      const p = project(Math.abs(P.fx[k]) * sx);
      let m = 0;
      for (let d = 5; d < 24.5; d += 1.5) {
        for (const sgn of [-1, 1]) {
          const [a, b] = dtft(p, P.fy[k] * sy + sgn * d, P.fx[k] < 0);
          tmp[m++] = a * a + b * b;
        }
      }
      tmp.sort();
      noise[k] = Math.max(1e-12, (tmp[12] + tmp[13]) / 2 / Math.LN2);
    }
  };
  measureNoise(peak.sx, peak.sy);

  const power = (sx: number, sy: number) => {
    values(sx, sy);
    let s = 0;
    for (let k = 0; k < n; k++) s += Math.log1p((rr[k] * rr[k] + ri[k] * ri[k]) / noise[k]);
    return s;
  };
  let sx = peak.sx;
  let sy = peak.sy;
  let bestP = power(sx, sy);
  const scan = (axis: 0 | 1, range: number, step: number) => {
    const x0 = sx;
    const y0 = sy;
    for (let d = -range; d <= range + 1e-12; d += step) {
      const cx = axis === 0 ? x0 + d : x0;
      const cy = axis === 1 ? y0 + d : y0;
      const p = power(cx, cy);
      if (p > bestP) {
        bestP = p;
        sx = cx;
        sy = cy;
      }
    }
  };

  scan(1, 0.001, 0.0001);
  scan(0, 0.08, 0.004);
  scan(0, 0.004, 0.001);
  scan(1, 0.0002, 0.00005);
  measureNoise(sx, sy);
  values(sx, sy);

  const dr = new Float64Array(n);
  const di = new Float64Array(n);
  const cr = new Float64Array(n);
  const ci = new Float64Array(n);
  let mirrorSum = 0;
  let powerSum = 0;
  let strong = 0;
  for (let k = 0; k < n; k++) {
    const sd = Math.sqrt(noise[k] / 2);
    dr[k] = (rr[k] * P.ur[k] + ri[k] * P.ui[k]) / sd;
    di[k] = (ri[k] * P.ur[k] - rr[k] * P.ui[k]) / sd;
    const mag = Math.hypot(dr[k], di[k]);
    const f = P.wn[k] * Math.min(1, CAP2 / Math.max(mag, 1e-9));
    cr[k] = dr[k] * f;
    ci[k] = di[k] * f;
    const [ma, mb] = dtft(project(Math.abs(P.fx[k]) * sx), P.fy[k] * sy, !(P.fx[k] < 0));
    mirrorSum += (ma * ma + mb * mb) / noise[k];
    powerSum += (mag * mag) / 2;
    if (mag * mag > 16) strong++;
  }

  const na = Math.max(4, Math.ceil((P.maxFx * 16) / P.A));
  const nb = Math.max(4, Math.ceil((P.maxFy * 16) / P.D));
  const ea = new Float64Array(n * na * 2);
  const eb = new Float64Array(n * nb * 2);
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < na; i++) {
      const th = (-2 * Math.PI * P.fx[k] * i) / (na * P.A);
      ea[(k * na + i) * 2] = Math.cos(th);
      ea[(k * na + i) * 2 + 1] = Math.sin(th);
    }
    for (let j = 0; j < nb; j++) {
      const th = (-2 * Math.PI * P.fy[k] * j) / (nb * P.D);
      eb[(k * nb + j) * 2] = Math.cos(th);
      eb[(k * nb + j) * 2 + 1] = Math.sin(th);
    }
  }
  let zc = -Infinity;
  let bi = 0;
  let bj = 0;
  const tr = new Float64Array(n);
  const ti = new Float64Array(n);
  for (let i = 0; i < na; i++) {
    for (let k = 0; k < n; k++) {
      const er = ea[(k * na + i) * 2];
      const ei = ea[(k * na + i) * 2 + 1];
      tr[k] = cr[k] * er - ci[k] * ei;
      ti[k] = cr[k] * ei + ci[k] * er;
    }
    for (let j = 0; j < nb; j++) {
      let s = 0;
      for (let k = 0; k < n; k++)
        s += tr[k] * eb[(k * nb + j) * 2] - ti[k] * eb[(k * nb + j) * 2 + 1];
      if (s > zc) {
        zc = s;
        bi = i;
        bj = j;
      }
    }
  }
  const a = bi / (na * P.A);
  const b = bj / (nb * P.D);
  let zu = 0;
  let coh = 0;
  let ampSum = 0;
  for (let k = 0; k < n; k++) {
    const th = -2 * Math.PI * (P.fx[k] * a + P.fy[k] * b);
    const xr = dr[k] * Math.cos(th) - di[k] * Math.sin(th);
    const xi = dr[k] * Math.sin(th) + di[k] * Math.cos(th);
    zu += P.wn[k] * xr;
    coh += P.amp[k] * Math.cos(Math.atan2(xi, xr));
    ampSum += P.amp[k];
  }
  return {
    sx,
    sy,
    zc,
    zu,
    coherence: coh / ampSum,
    mirror: mirrorSum / Math.max(powerSum, 1e-9),
    strong,
    a,
    b,
  };
}

export interface BroadbandFit {
  sx: number;

  x: number;
  y: number;

  peak: number;

  z: number;
  blocks: number;

  tried: number;
}

function resampleX(src: Float32Array, w0: number, h: number, w: number): Float32Array {
  if (w === w0) return src;
  const out = new Float32Array(w * h);
  const i0 = new Int32Array(w);
  const t = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const pos = ((x + 0.5) * w0) / w - 0.5;
    const i = Math.min(w0 - 2, Math.max(0, Math.floor(pos)));
    i0[x] = i;
    t[x] = Math.min(1, Math.max(0, pos - i));
  }
  for (let y = 0; y < h; y++) {
    const so = y * w0;
    const o = y * w;
    for (let x = 0; x < w; x++)
      out[o + x] = src[so + i0[x]] * (1 - t[x]) + src[so + i0[x] + 1] * t[x];
  }
  return out;
}

function halve(
  src: Float32Array,
  w: number,
  h: number,
  px: number,
  py: number,
): { data: Float32Array; w: number; h: number } {
  const w2 = (w - px) >> 1;
  const h2 = (h - py) >> 1;
  const out = new Float32Array(w2 * h2);
  for (let y = 0; y < h2; y++) {
    const r0 = (2 * y + py) * w + px;
    const r1 = r0 + w;
    for (let x = 0; x < w2; x++)
      out[y * w2 + x] =
        (src[r0 + 2 * x] + src[r0 + 2 * x + 1] + src[r1 + 2 * x] + src[r1 + 2 * x + 1]) / 4;
  }
  return { data: out, w: w2, h: h2 };
}

function blockZ(
  r: Float32Array,
  w2: number,
  h2: number,
  key: Int8Array,
  H: number,
  X: number,
  Y: number,
): { z: number; blocks: number } {
  const tx0 = X >= 0 ? 0 : -X;
  const kx0 = X >= 0 ? X : 0;
  const ty0 = Y >= 0 ? 0 : -Y;
  const ky0 = Y >= 0 ? Y : 0;
  const nbx = Math.floor(Math.min(w2 - tx0, H - kx0) / BLOCK);
  const nby = Math.floor(Math.min(h2 - ty0, H - ky0) / BLOCK);
  if (nbx < 4 || nby < 4) return { z: 0, blocks: 0 };
  let sum = 0;
  let sq = 0;
  for (let by = 0; by < nby; by++) {
    for (let bx = 0; bx < nbx; bx++) {
      let s = 0;
      for (let y = 0; y < BLOCK; y++) {
        const to = (ty0 + by * BLOCK + y) * w2 + tx0 + bx * BLOCK;
        const ko = (ky0 + by * BLOCK + y) * H + kx0 + bx * BLOCK;
        for (let x = 0; x < BLOCK; x++) s += r[to + x] * key[ko + x];
      }
      sum += s;
      sq += s * s;
    }
  }
  return { z: sq > 0 ? sum / Math.sqrt(sq) : 0, blocks: nbx * nby };
}

function broadbandFit(
  luma: Float64Array,
  w: number,
  h: number,
  crop: CropKey,
  P: Prepared,
  fit: CarrierFit,
): BroadbandFit | undefined {
  const C = crop.frame;
  const H = crop.size;
  const w0 = Math.round(fit.sx * C);
  const h0 = Math.round(fit.sy * C);
  if (Math.min(w0, h0) < 128 || h0 > 2 * NF) return undefined;

  const res = planeResidual(resizePlane(luma, w, h, w0, h0), w0, h0).clipped;
  const key = keySpectrum(crop, P);
  const fft = fft2d();
  const re = new Float64Array(NF * NF);
  const im = new Float64Array(NF * NF);
  const pick = new Uint8Array(NF);
  const h2 = h0 >> 1;
  const yr: [number, number] = h2 <= H ? [0, H - h2] : [H - h2, 0];
  const offY = 0.5 * (1 - fit.sy);
  let best: { score: number; d: number; sx: number; x: number; y: number; w: number } | undefined;
  let tried = 0;
  const evaluate = (d: number) => {
    const sx = fit.sx + d;
    const wc = Math.round(sx * C);
    if (wc < 128 || wc > 2 * NF) return;
    const r2 = halve(resampleX(res, w0, h0, wc), wc, h0, 0, 0);
    const w2 = r2.w;
    const xr: [number, number] = w2 <= H ? [0, H - w2] : [H - w2, 0];

    const cand: number[] = [];
    pick.fill(0);
    const offX = 0.5 * (1 - sx);
    const nLo = Math.ceil(((2 * yr[0] - 3 - offY) / C - fit.b) * P.D);
    const nHi = Math.floor(((2 * yr[1] + 3 - offY) / C - fit.b) * P.D);

    const a0 = fit.a - 0.5 * d;
    for (let n = nLo; n <= nHi; n++) {
      const Y0 = Math.round(((fit.b + n / P.D) * C + offY) / 2);
      const shift = a0 - (P.B * n) / (P.A * P.D);
      const mLo = Math.ceil(((2 * xr[0] - 5 - offX) / C - shift) * P.A);
      const mHi = Math.floor(((2 * xr[1] + 5 - offX) / C - shift) * P.A);
      for (let m = mLo; m <= mHi; m++) {
        const X0 = Math.round(((shift + m / P.A) * C + offX) / 2);
        for (let dy = -1; dy <= 1; dy++) {
          const Y = Y0 + dy;
          if (Y < yr[0] || Y > yr[1]) continue;
          for (let dx = -3; dx <= 3; dx++) {
            const X = X0 + dx;
            if (X < xr[0] || X > xr[1]) continue;
            cand.push(X, Y);
            pick[(X + NF) % NF] = 1;
          }
        }
      }
    }
    if (cand.length === 0) return;

    re.fill(0);
    im.fill(0);
    for (let y = 0; y < r2.h; y++)
      for (let x = 0; x < w2; x++) re[y * NF + x] = r2.data[y * w2 + x];
    fft.cols(re, im, w2);
    fft.rows(re, im);
    let energy = 0;
    for (let i = 0; i < NF * NF; i++) {
      const ar = re[i];
      const ai = im[i];

      const pr = ar * key.re[i] + ai * key.im[i];
      const pi = ar * key.im[i] - ai * key.re[i];
      re[i] = pr;
      im[i] = -pi;
      energy += pr * pr + pi * pi;
    }

    const sd = Math.sqrt(Math.max(1e-30, energy - re[0] * re[0]));

    fft.rows(re, im);
    fft.cols(re, im, NF, pick);
    for (let i = 0; i < cand.length; i += 2) {
      tried++;
      const score = re[((cand[i + 1] + NF) % NF) * NF + ((cand[i] + NF) % NF)] / sd;
      if (!best || score > best.score) best = { score, d, sx, x: cand[i], y: cand[i + 1], w: wc };
    }
  };

  const steps = Math.round(SX_FINE_RANGE / SX_FINE_STEP);
  for (let i = 0; i <= steps; i++) {
    evaluate(i * SX_FINE_STEP);
    if (i > 0) evaluate(-i * SX_FINE_STEP);
    if (i === 3 && best && best.score >= 7.5 && Math.abs(best.d) < 2.5 * SX_FINE_STEP) break;
  }
  if (!best) return undefined;
  const found = best as { score: number; d: number; sx: number; x: number; y: number; w: number };

  const rs = resampleX(res, w0, h0, found.w);
  let out = { z: -Infinity, blocks: 0 };
  for (let py = 0; py < 2; py++) {
    for (let px = 0; px < 2; px++) {
      const r2 = halve(rs, found.w, h0, px, py);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const c = blockZ(r2.data, r2.w, r2.h, crop.data, H, found.x + dx, found.y + dy);
          if (c.blocks > 0 && c.z > out.z) out = c;
        }
      }
    }
  }
  if (out.blocks === 0) return undefined;
  return {
    sx: found.sx,
    x: found.x,
    y: found.y,
    peak: found.score,
    z: out.z,
    blocks: out.blocks,
    tried: tried + 36,
  };
}

export interface CropTrace {
  comb: CombPeak;

  carriers?: CarrierFit;

  broadband?: BroadbandFit;
  level: 'none' | 'match' | 'strong' | 'definitive';

  joint?: boolean;

  ms: number[];
}

export function cropGate(n: number, comb: CombPeak, fit: CarrierFit): boolean {
  return (
    comb.t >= COMB_PER_CARRIER * n &&
    fit.mirror <= MIRROR_MAX &&
    fit.coherence >= COHERENCE_MIN &&
    fit.zc >= CARRIER_MIN
  );
}

export function cropGateJoint(fit: CarrierFit): boolean {
  return fit.zc >= JOINT.carrier && fit.coherence >= JOINT.coherence && fit.mirror <= JOINT.mirror;
}

export function broadbandChance(bb: BroadbandFit): number {
  return Math.min(1, upperTail(bb.z / NULL_SD) * bb.tried);
}

export function canvasCropTrace(
  luma: Float64Array,
  w: number,
  h: number,
  res: Int8Array,
  key: CanvasKey,
  force: boolean | 'carriers' = false,
): CropTrace | undefined {
  const crop = key.crop;
  if (!crop || crop.frame !== key.size || res.length !== key.size * key.size) return undefined;
  const P = prepare(crop);
  if (!P) return undefined;
  const C = key.size;
  const NC = Math.floor(C / DEC);

  const rd = new Float32Array(C * NC);
  for (let y = 0; y < C; y++) {
    for (let j = 0; j < NC; j++) {
      let s = 0;
      const off = y * C + j * DEC;
      for (let x = 0; x < DEC; x++) s += res[off + x];
      rd[y * NC + j] = s / DEC;
    }
  }
  const t0 = Date.now();
  const peak = comb(rd, C, NC, P);
  const trace: CropTrace = { comb: peak, level: 'none', ms: [Date.now() - t0] };
  if (!force && peak.t < Math.min(COMB_JOINT, COMB_PER_CARRIER * P.n)) return trace;
  const t1 = Date.now();
  const fit = carrierFit(rd, C, NC, P, peak);
  trace.carriers = fit;
  trace.ms.push(Date.now() - t1);
  const gate = cropGate(P.n, peak, fit);
  const joint = cropGateJoint(fit);
  if (force !== true && !gate && !joint) return trace;
  const t2 = Date.now();
  const bb = broadbandFit(luma, w, h, crop, P, fit);
  trace.broadband = bb;
  trace.ms.push(Date.now() - t2);
  if (gate && bb) {
    trace.level =
      bb.z >= CROP_LEVELS.definitive
        ? 'definitive'
        : bb.z >= CROP_LEVELS.strong
          ? 'strong'
          : bb.z >= CROP_LEVELS.match
            ? 'match'
            : 'none';
  }

  if (trace.level === 'none' && joint && bb && broadbandChance(bb) <= JOINT.chance) {
    trace.level = 'match';
    trace.joint = true;
  }
  return trace;
}
