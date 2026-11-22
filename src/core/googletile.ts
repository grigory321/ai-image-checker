import { GOO_PATTERN, GOO_PHASE } from './goophasedata';
import { gaussianBlur } from './lattice';
import { ORIENTATIONS, orientationLabel } from './openaitile';
import { type PhaseTable, mulberry32, oneIn, upperTail } from './phasetest';
import type { Evidence, Pixels } from './types';

const P = 16;

const MAX_SIDE = 2560;

const CLIP = 1;

const BAND = 64;

const DECOYS = 256;

const YCLIP = 3;

const AREA_2K = [4.05e6, 4.45e6] as const;

const MIN_SCALE = 0.7;

const MAX_SCALE = 2;

const WINDOW = 4;

const WEIGHT_FLOOR = 0.5;

const ORIENT_DECOYS = 96;

const ORIENT_FLOOR = 0.3;

const LEVELS = [
  { level: 'definitive', lc: 6.5, sc: 4.5, p: 1e-7 },
  { level: 'strong', lc: 5.5, sc: 3.8, p: 2e-6 },
  { level: 'match', lc: 5.0, sc: 3.2, p: 5e-5 },
  { level: 'hint', lc: 4.0, sc: 3.0, p: 1 },
] as const;

const CROP_LEVELS = [
  { level: 'strong', lc: 6.5, sc: 4.5, p: 1e-7 },
  { level: 'match', lc: 5.5, sc: 4.1, p: 5e-6 },
  { level: 'hint', lc: 5.0, sc: 3.6, p: 1 },
] as const;

const ANCHOR_LEVELS = [
  { level: 'strong', lc: 5.5, sc: 3.8, p: 2e-6 },
  { level: 'match', lc: 5.0, sc: 3.5, p: 2e-5 },
  { level: 'hint', lc: 4.0, sc: 3.0, p: 1 },
] as const;

const CROP_MAX_SIDE = 3600;
const CROP_MAX_AREA = 6.5e6;

export type GoogleLevel = 'none' | 'hint' | 'match' | 'strong' | 'definitive';
const RANK: readonly GoogleLevel[] = ['none', 'hint', 'match', 'strong', 'definitive'];

export interface GoogleTemplate {
  phase: PhaseTable;

  pattern: ArrayLike<number>;
}

const DEFAULT_TEMPLATE: GoogleTemplate = { phase: GOO_PHASE, pattern: GOO_PATTERN };

export interface GoogleMatch {
  level: GoogleLevel;

  kind: 'native' | 'resized' | 'anchored' | 'cropped';

  sc: number;

  lc: number;

  p: number;

  width: number;
  height: number;

  tested: number;

  orient?: number;

  shift?: [dy: number, dx: number];
}

export function is2K(w: number, h: number): boolean {
  return w % P === 0 && h % P === 0 && w * h >= AREA_2K[0] && w * h <= AREA_2K[1];
}

export function candidates2K(w: number, h: number): [number, number][] {
  const out: [number, number][] = [];
  for (let w0 = Math.ceil(w / MAX_SCALE / P) * P; w0 <= 8192; w0 += P) {
    const h0 = Math.round((h * w0) / w / P) * P;
    if (w0 * h0 > AREA_2K[1]) break;
    if (w0 * h0 < AREA_2K[0] || Math.abs(h0 / w0 - h / w) > (0.004 * h) / w) continue;
    if (w0 === w && h0 === h) continue;

    if ((w0 - w) * (h0 - h) < 0) continue;
    if (w / w0 < MIN_SCALE) continue;
    out.push([w0, h0]);
  }
  return out;
}

function orthant(a: number, b: number, rho: number): number {
  const s = Math.sqrt(1 - rho * rho);
  const step = 0.02;
  let sum = 0;
  for (let i = 0; i < 500; i++) {
    const x = a + (i + 0.5) * step;
    sum += Math.exp(-0.5 * x * x) * upperTail((b - rho * x) / s);
  }
  return (sum * step) / Math.sqrt(2 * Math.PI);
}

function chanceFor(lc: number, sc: number): number {
  const RHO = 0.6;
  const TRIALS = 12;
  const LC_SCALE = 1.07;
  const SAFETY = 3;
  const a = lc / LC_SCALE;
  return Math.min(
    1,
    SAFETY * (TRIALS * orthant(a, sc, RHO) + TRIALS * TRIALS * upperTail(a) * upperTail(sc)),
  );
}

function chanceSingle(lc: number, sc: number): number {
  return Math.min(1, 3 * orthant(lc / 1.07, sc, 0.6));
}

const DCT = (() => {
  const c = new Float64Array(64);
  for (let u = 0; u < 8; u++)
    for (let x = 0; x < 8; x++)
      c[u * 8 + x] = Math.sqrt((u ? 2 : 1) / 8) * Math.cos((Math.PI * (2 * x + 1) * u) / 16);
  return c;
})();

const PART = new Float64Array(64);
const TMP = new Float64Array(64);

function blockBasis(t: Float64Array, out: Float64Array): Float64Array {
  for (let g = 0; g < 3; g++) {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const t00 = t[y * P + x];
        const t01 = t[y * P + x + 8];
        const t10 = t[(y + 8) * P + x];
        const t11 = t[(y + 8) * P + x + 8];
        PART[y * 8 + x] =
          (g === 0
            ? t00 - t01 + t10 - t11
            : g === 1
              ? t00 + t01 - t10 - t11
              : t00 - t01 - t10 + t11) / 2;
      }
    }

    for (let y = 0; y < 8; y++) {
      for (let v = 0; v < 8; v++) {
        let s = 0;
        for (let x = 0; x < 8; x++) s += PART[y * 8 + x] * DCT[v * 8 + x];
        TMP[y * 8 + v] = s;
      }
    }
    for (let u = 0; u < 8; u++) {
      for (let v = 0; v < 8; v++) {
        let s = 0;
        for (let y = 0; y < 8; y++) s += DCT[u * 8 + y] * TMP[y * 8 + v];
        out[g * 64 + u * 8 + v] = s;
      }
    }
  }
  return out;
}

const ZCLIP = 5;

interface Prepared {
  n: number;
  a: Int32Array;
  b: Int32Array;
  rho: Float64Array;
  cosPhase: Float64Array;
  sinPhase: Float64Array;

  parity: Uint8Array;

  self: Uint8Array;

  basisRe: Float64Array;
  basisIm: Float64Array;

  fr: Float64Array;
  fi: Float64Array;

  window: ShiftTable;

  torus?: ShiftTable;
}

interface ShiftTable {
  count: number;

  shiftCos: Float64Array;
  shiftSin: Float64Array;

  blocks: Float64Array[];
}

const PREPARED = new WeakMap<GoogleTemplate, Prepared>();

function prepare(tpl: GoogleTemplate): Prepared {
  const cached = PREPARED.get(tpl);
  if (cached) return cached;
  const rows = tpl.phase.filter(([ch]) => ch === 0);
  const n = rows.length;
  const pr: Prepared = {
    n,
    a: Int32Array.from(rows, (r) => r[1]),
    b: Int32Array.from(rows, (r) => r[2]),
    rho: Float64Array.from(rows, (r) => r[4]),
    cosPhase: Float64Array.from(rows, (r) => Math.cos(r[3])),
    sinPhase: Float64Array.from(rows, (r) => Math.sin(r[3])),
    parity: Uint8Array.from(rows, (r) => (r[1] & 1) * 2 + (r[2] & 1)),
    self: Uint8Array.from(rows, (r) =>
      (r[1] === 0 || r[1] === -8) && (r[2] === 0 || r[2] === -8) ? 1 : 0,
    ),
    basisRe: new Float64Array(n * 256),
    basisIm: new Float64Array(n * 256),
    fr: new Float64Array(256),
    fi: new Float64Array(256),
    window: { count: 0, shiftCos: new Float64Array(0), shiftSin: new Float64Array(0), blocks: [] },
  };
  for (let k = 0; k < n; k++) {
    for (let y = 0; y < P; y++) {
      for (let x = 0; x < P; x++) {
        const th = (2 * Math.PI * (pr.a[k] * y + pr.b[k] * x)) / P;
        pr.basisRe[k * 256 + y * P + x] = Math.cos(th) / 256;
        pr.basisIm[k * 256 + y * P + x] = -Math.sin(th) / 256;
      }
    }
  }
  for (let a = 0; a < P; a++) {
    for (let b = 0; b < P; b++) {
      let r = 0;
      let i = 0;
      for (let y = 0; y < P; y++) {
        for (let x = 0; x < P; x++) {
          const th = (-2 * Math.PI * (a * y + b * x)) / P;
          r += tpl.pattern[y * P + x] * Math.cos(th);
          i += tpl.pattern[y * P + x] * Math.sin(th);
        }
      }
      pr.fr[a * P + b] = r;
      pr.fi[a * P + b] = i;
    }
  }
  const shifts: [number, number][] = [];
  for (let u = -WINDOW; u <= WINDOW; u++)
    for (let v = -WINDOW; v <= WINDOW; v++) shifts.push([u, v]);
  pr.window = shiftTable(pr, shifts);
  PREPARED.set(tpl, pr);
  return pr;
}

function shiftTable(pr: Prepared, shifts: readonly (readonly [number, number])[]): ShiftTable {
  const n = pr.n;
  const t: ShiftTable = {
    count: shifts.length,
    shiftCos: new Float64Array(shifts.length * n),
    shiftSin: new Float64Array(shifts.length * n),
    blocks: [],
  };
  const shifted = new Float64Array(256);
  shifts.forEach(([u, v], s) => {
    for (let k = 0; k < n; k++) {
      const th = (2 * Math.PI * (pr.a[k] * u + pr.b[k] * v)) / (4 * P);
      t.shiftCos[s * n + k] = Math.cos(th);
      t.shiftSin[s * n + k] = Math.sin(th);
    }

    shifted.fill(0);
    for (let a = 0; a < P; a++) {
      const fa = a < 8 ? a : a - P;
      for (let b = 0; b < P; b++) {
        const fb = b < 8 ? b : b - P;
        const r = pr.fr[a * P + b];
        const i = pr.fi[a * P + b];
        if (Math.abs(r) + Math.abs(i) < 1e-12) continue;
        for (let y = 0; y < P; y++) {
          for (let x = 0; x < P; x++) {
            const th = (2 * Math.PI * (fa * (y - u / 4) + fb * (x - v / 4))) / P;
            shifted[y * P + x] += (r * Math.cos(th) - i * Math.sin(th)) / 256;
          }
        }
      }
    }
    t.blocks.push(blockBasis(shifted, new Float64Array(192)));
  });
  return t;
}

function torusTable(pr: Prepared): ShiftTable {
  if (!pr.torus) {
    const shifts: [number, number][] = [];
    for (let dy = 0; dy < P; dy++) for (let dx = 0; dx < P; dx++) shifts.push([4 * dy, 4 * dx]);
    pr.torus = shiftTable(pr, shifts);
  }
  return pr.torus;
}

interface Folded {
  tile: Float64Array;

  decoys: Float64Array[];
}

function balancedSigns(n: number, rand: () => number): Int8Array {
  const s = new Int8Array(n).fill(1);
  const idx = Int32Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < n >> 1; i++) {
    const j = i + Math.floor(rand() * (n - i));
    const t = idx[i];
    idx[i] = idx[j];
    idx[j] = t;
    s[idx[i]] = -1;
  }
  return s;
}

function bandFold(
  res: Float32Array,
  rw: number,
  rh: number,
  w: number,
  h: number,
  w0: number,
  h0: number,
): Folded | undefined {
  const even = (n: number) => n - (n % 2);
  const nbx = even(Math.floor((Math.floor(((rw - 0.5) * w0) / w) + 1) / BAND));
  const nby = even(Math.floor((Math.floor(((rh - 0.5) * h0) / h) + 1) / BAND));
  if (nbx < 2 || nby < 2) return undefined;
  const xo = new Int32Array(rw);
  const yo = new Int32Array(rh);
  let xEnd = 0;
  let yEnd = 0;
  for (let x = 0; x < rw; x++) {
    const xi = Math.floor(((x + 0.5) * w0) / w);
    if (xi >= nbx * BAND) break;
    xo[x] = Math.floor(xi / BAND) * 256 + (xi % P);
    xEnd = x + 1;
  }
  for (let y = 0; y < rh; y++) {
    const yi = Math.floor(((y + 0.5) * h0) / h);
    if (yi >= nby * BAND) break;
    yo[y] = Math.floor(yi / BAND) * nbx * 256 + (yi % P) * P;
    yEnd = y + 1;
  }
  const bt = new Float32Array(nby * nbx * 256);
  for (let y = 0; y < yEnd; y++) {
    const base = yo[y];
    const off = y * rw;
    for (let x = 0; x < xEnd; x++) bt[base + xo[x]] += res[off + x];
  }

  const col = new Float64Array(nbx * 64);
  const row = new Float64Array(nby * 64);
  const diag = new Float32Array(nby * nbx * 64);
  for (let by = 0; by < nby; by++) {
    for (let bx = 0; bx < nbx; bx++) {
      const o = (by * nbx + bx) * 256;
      const c = bx * 64;
      const r = by * 64;
      const d = (by * nbx + bx) * 64;
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const t00 = bt[o + y * P + x];
          const t01 = bt[o + y * P + x + 8];
          const t10 = bt[o + (y + 8) * P + x];
          const t11 = bt[o + (y + 8) * P + x + 8];
          const k = y * 8 + x;
          col[c + k] += (t00 - t01 + t10 - t11) / 4;
          row[r + k] += (t00 + t01 - t10 - t11) / 4;
          diag[d + k] = (t00 - t01 - t10 + t11) / 4;
        }
      }
    }
  }
  const acc = new Float64Array(64);
  const assemble = (ex?: Int8Array, ey?: Int8Array): Float64Array => {
    const a = new Float64Array(64);
    const b = new Float64Array(64);
    const q = new Float64Array(64);
    for (let bx = 0; bx < nbx; bx++) {
      const s = ex ? ex[bx] : 1;
      for (let k = 0; k < 64; k++) a[k] += s * col[bx * 64 + k];
    }
    for (let by = 0; by < nby; by++) {
      const s = ey ? ey[by] : 1;
      for (let k = 0; k < 64; k++) b[k] += s * row[by * 64 + k];
      acc.fill(0);
      for (let bx = 0; bx < nbx; bx++) {
        const o = (by * nbx + bx) * 64;
        if (!ex || ex[bx] > 0) for (let k = 0; k < 64; k++) acc[k] += diag[o + k];
        else for (let k = 0; k < 64; k++) acc[k] -= diag[o + k];
      }
      for (let k = 0; k < 64; k++) q[k] += s * acc[k];
    }
    const t = new Float64Array(256);
    for (let y = 0; y < P; y++) {
      for (let x = 0; x < P; x++) {
        const k = (y & 7) * 8 + (x & 7);
        const sx = x < 8 ? 1 : -1;
        const sy = y < 8 ? 1 : -1;
        t[y * P + x] = sx * a[k] + sy * b[k] + sx * sy * q[k];
      }
    }
    return t;
  };

  const rand = mulberry32(0x600613);
  const decoys: Float64Array[] = [];
  for (let d = 0; d < DECOYS; d++)
    decoys.push(assemble(balancedSigns(nbx, rand), balancedSigns(nby, rand)));
  return { tile: assemble(), decoys };
}

function measure(
  f: Folded,
  tpl: GoogleTemplate,
  sx: number,
  sy: number,
): { sc: number; lc: number } {
  const pr = prepare(tpl);
  const e = evaluate(f, pr, pr.window, sx, sy);
  let sc = -Infinity;
  let lc = -Infinity;
  for (let s = 0; s < pr.window.count; s++) {
    sc = Math.max(sc, e.sc[s]);
    lc = Math.max(lc, e.lc[s]);
  }
  return { sc, lc };
}

function evaluate(
  f: Folded,
  pr: Prepared,
  tb: ShiftTable,
  sx: number,
  sy: number,
): { sc: Float64Array; lc: Float64Array } {
  const n = pr.n;
  const nd = f.decoys.length;
  const SHIFTS = tb.count;
  const scAt = new Float64Array(SHIFTS);
  const lcAt = new Float64Array(SHIFTS);

  const use = new Uint8Array(n);
  for (let k = 0; k < n; k++)
    use[k] = Math.abs(pr.a[k]) / (P * sy) <= 0.5 && Math.abs(pr.b[k]) / (P * sx) <= 0.5 ? 1 : 0;
  const coef = (t: Float64Array, re: Float64Array, im: Float64Array, at: number) => {
    for (let k = 0; k < n; k++) {
      if (!use[k]) continue;
      let r = 0;
      let i = 0;
      const o = k * 256;
      for (let c = 0; c < 256; c++) {
        r += t[c] * pr.basisRe[o + c];
        i += t[c] * pr.basisIm[o + c];
      }
      re[at + k] = r;
      im[at + k] = i;
    }
  };
  const dre = new Float64Array(nd * n);
  const dim = new Float64Array(nd * n);
  const noise = new Float64Array(n);
  for (let d = 0; d < nd; d++) {
    coef(f.decoys[d], dre, dim, d * n);
    for (let k = 0; k < n; k++) noise[k] += (dre[d * n + k] ** 2 + dim[d * n + k] ** 2) / nd;
  }
  for (let k = 0; k < n; k++) noise[k] = Math.sqrt(noise[k]) + 1e-30;
  const mc = new Float64Array(n);
  const ms = new Float64Array(n);

  const terms = (re: Float64Array, im: Float64Array, at: number): number => {
    let v = 0;
    for (let k = 0; k < n; k++) {
      if (!use[k]) {
        mc[k] = ms[k] = 0;
        continue;
      }
      const r = re[at + k];
      const i = im[at + k];
      const amp = Math.hypot(r, i) + 1e-30;
      const m = Math.min(amp / noise[k], ZCLIP) * pr.rho[k];
      mc[k] = (m * (r * pr.cosPhase[k] + i * pr.sinPhase[k])) / amp;
      ms[k] = pr.self[k] ? 0 : (m * (i * pr.cosPhase[k] - r * pr.sinPhase[k])) / amp;
      v += pr.self[k] ? m * m : (m * m) / 2;
    }
    return Math.sqrt(v + 1e-30);
  };
  const spread = new Float64Array(SHIFTS);
  for (let d = 0; d < nd; d++) {
    const norm = terms(dre, dim, d * n);
    for (let s = 0; s < SHIFTS; s++) {
      const o = s * n;
      let p0 = 0;
      let p1 = 0;
      let p2 = 0;
      let p3 = 0;
      for (let k = 0; k < n; k++) {
        const x = mc[k] * tb.shiftCos[o + k] - ms[k] * tb.shiftSin[o + k];
        const g = pr.parity[k];
        if (g === 3) p3 += x;
        else if (g === 2) p2 += x;
        else if (g === 1) p1 += x;
        else p0 += x;
      }
      spread[s] += (p0 * p0 + p1 * p1 + p2 * p2 + p3 * p3) / (norm * norm * nd);
    }
  }
  const tre = new Float64Array(n);
  const tim = new Float64Array(n);
  coef(f.tile, tre, tim, 0);
  const norm = terms(tre, tim, 0);
  for (let s = 0; s < SHIFTS; s++) {
    let v = 0;
    for (let k = 0; k < n; k++)
      v += mc[k] * tb.shiftCos[s * n + k] - ms[k] * tb.shiftSin[s * n + k];
    scAt[s] = v / norm / Math.max(1, Math.sqrt(spread[s]));
  }

  const g = blockBasis(f.tile, new Float64Array(192));
  const gd = new Float64Array(nd * 192);
  const sd = new Float64Array(64);
  const one = new Float64Array(192);
  for (let d = 0; d < nd; d++) {
    blockBasis(f.decoys[d], one);
    gd.set(one, d * 192);
    for (let k = 0; k < 192; k++) sd[k & 63] += one[k] * one[k];
  }
  for (let k = 0; k < 64; k++) sd[k] = Math.sqrt(sd[k] / (3 * nd) + 1e-30);
  const clip = (v: number) => (v > YCLIP ? YCLIP : v < -YCLIP ? -YCLIP : v);
  for (let k = 0; k < 192; k++) g[k] = clip(g[k] / sd[k & 63]);
  for (let d = 0; d < nd; d++)
    for (let k = 0; k < 192; k++) gd[d * 192 + k] = clip(gd[d * 192 + k] / sd[k & 63]);

  let w2 = 0;
  for (let k = 0; k < 64; k++) w2 += (sd[k] * sd[k]) / 64;
  const weight = Float64Array.from(sd, (v) => v / (v * v + WEIGHT_FLOOR * WEIGHT_FLOOR * w2));
  const tau = new Float64Array(192);
  for (let s = 0; s < SHIFTS; s++) {
    const gp = tb.blocks[s];
    let n2 = 0;
    let l = 0;
    for (let k = 0; k < 192; k++) {
      tau[k] = gp[k] * weight[k & 63];
      n2 += tau[k] * tau[k];
      l += tau[k] * g[k];
    }
    let v2 = 0;
    for (let d = 0; d < nd; d++) {
      const o = d * 192;
      let p0 = 0;
      let p1 = 0;
      let p2 = 0;
      for (let k = 0; k < 64; k++) {
        p0 += tau[k] * gd[o + k];
        p1 += tau[64 + k] * gd[o + 64 + k];
        p2 += tau[128 + k] * gd[o + 128 + k];
      }
      v2 += p0 * p0 + p1 * p1 + p2 * p2;
    }

    lcAt[s] = l / Math.sqrt(Math.max(n2, v2 / nd) + 1e-30);
  }
  return { sc: scAt, lc: lcAt };
}

function residualOf(px: Pixels, k = 1): { res: Float32Array; rw: number; rh: number } {
  const { width: w, data } = px;
  const rw = Math.min(Math.floor(px.width / k), MAX_SIDE);
  const rh = Math.min(Math.floor(px.height / k), MAX_SIDE);
  const luma = new Float64Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      let v = 0;
      for (let dy = 0; dy < k; dy++) {
        for (let dx = 0; dx < k; dx++) {
          const i = ((y * k + dy) * w + x * k + dx) * 4;
          v += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        }
      }
      luma[y * rw + x] = v / (k * k);
    }
  }
  const blur = gaussianBlur(luma, rw, rh, 2);
  const res = new Float32Array(rw * rh);
  let mean = 0;
  for (let i = 0; i < rw * rh; i++) {
    res[i] = Math.max(-CLIP, Math.min(CLIP, luma[i] - blur[i]));
    mean += res[i];
  }

  mean /= rw * rh;
  for (let i = 0; i < rw * rh; i++) res[i] -= mean;
  return { res, rw, rh };
}

export function googleTileMeasure(
  px: Pixels,
  w0: number,
  h0: number,
  tpl: GoogleTemplate = DEFAULT_TEMPLATE,
): { sc: number; lc: number } {
  const { res, rw, rh } = residualOf(px);
  const f = bandFold(res, rw, rh, px.width, px.height, w0, h0);
  return f ? measure(f, tpl, px.width / w0, px.height / h0) : { sc: 0, lc: 0 };
}

export function googleTileTorus(
  px: Pixels,
  tpl: GoogleTemplate = DEFAULT_TEMPLATE,
): { sc: Float64Array; lc: Float64Array } | undefined {
  const { res, rw, rh } = residualOf(px);
  const f = bandFold(res, rw, rh, px.width, px.height, px.width, px.height);
  if (!f) return undefined;
  const pr = prepare(tpl);
  return evaluate(f, pr, torusTable(pr), 1, 1);
}

export function googleTileScan(px: Pixels, tpl: GoogleTemplate = DEFAULT_TEMPLATE): GoogleMatch[] {
  const { width: w, height: h } = px;
  if (w < 700 || h < 700) return [];
  const hypotheses: [number, number, 'native' | 'resized'][] = is2K(w, h)
    ? [[w, h, 'native']]
    : candidates2K(w, h).map(([w0, h0]) => [w0, h0, 'resized']);
  const cropSized = w <= CROP_MAX_SIDE && h <= CROP_MAX_SIDE && w * h <= CROP_MAX_AREA;
  if (hypotheses.length === 0 && !cropSized) return [];
  const { res, rw, rh } = residualOf(px);
  const grade = (lc: number, sc: number, p: number): GoogleLevel =>
    LEVELS.find((t) => lc >= t.lc && sc >= t.sc && p <= t.p)?.level ?? 'none';
  let half: ReturnType<typeof residualOf> | undefined;
  const out = hypotheses.map(([w0, h0, kind]): GoogleMatch => {
    const doubled = w === 2 * w0 && h === 2 * h0;
    if (doubled) half ??= residualOf(px, 2);
    const f = doubled
      ? bandFold(half!.res, half!.rw, half!.rh, w0, h0, w0, h0)
      : bandFold(res, rw, rh, w, h, w0, h0);
    const [sx, sy] = doubled ? [1, 1] : [w / w0, h / h0];
    const { sc, lc } = f ? measure(f, tpl, sx, sy) : { sc: 0, lc: 0 };
    const p = Math.min(1, chanceFor(lc, sc) * hypotheses.length);
    let best: GoogleMatch = {
      level: grade(lc, sc, p),
      kind,
      sc,
      lc,
      p,
      width: w0,
      height: h0,
      tested: hypotheses.length,
    };

    if (f && RANK.indexOf(best.level) < RANK.indexOf('match')) {
      const some = f.decoys.slice(0, ORIENT_DECOYS);
      for (const o of ORIENTATIONS) {
        const turned: Folded = {
          tile: orientTile(f.tile, o),
          decoys: some.map((d) => orientTile(d, o)),
        };
        const m = o & 4 ? measure(turned, tpl, sy, sx) : measure(turned, tpl, sx, sy);
        const po = Math.min(1, chanceFor(m.lc, m.sc) * hypotheses.length * ORIENTATIONS.length);

        const level = grade(m.lc - ORIENT_FLOOR, m.sc - ORIENT_FLOOR, po);
        if (
          RANK.indexOf(level) >= RANK.indexOf('match') &&
          RANK.indexOf(level) > RANK.indexOf(best.level)
        )
          best = {
            level,
            kind,
            sc: m.sc,
            lc: m.lc,
            p: po,
            width: w0,
            height: h0,
            tested: hypotheses.length,
            orient: o,
          };
      }
    }
    return best;
  });

  if (cropSized && !out.some((m) => RANK.indexOf(m.level) >= RANK.indexOf('match'))) {
    const f = bandFold(res, rw, rh, w, h, w, h);
    if (f) {
      const pr = prepare(tpl);
      const e = evaluate(f, pr, torusTable(pr), 1, 1);
      if (!is2K(w, h)) {
        const m = measure(f, tpl, 1, 1);
        const p = Math.min(1, chanceFor(m.lc, m.sc) * 2);
        const level =
          ANCHOR_LEVELS.find((t) => m.lc >= t.lc && m.sc >= t.sc && p <= t.p)?.level ?? 'none';
        out.push({
          level,
          kind: 'anchored',
          sc: m.sc,
          lc: m.lc,
          p,
          width: w,
          height: h,
          tested: 1,
        });
      }
      let k = 1;
      let pk = Infinity;
      for (let s = 1; s < 256; s++) {
        const ps = chanceSingle(e.lc[s], e.sc[s]);
        if (ps < pk) {
          pk = ps;
          k = s;
        }
      }
      const p = Math.min(1, pk * 2 * 255);
      const level =
        CROP_LEVELS.find((t) => e.lc[k] >= t.lc && e.sc[k] >= t.sc && p <= t.p)?.level ?? 'none';
      out.push({
        level,
        kind: 'cropped',
        sc: e.sc[k],
        lc: e.lc[k],
        p,
        width: w,
        height: h,
        tested: 255,
        shift: [k >> 4, k & 15],
      });
    }
  }
  return out;
}

function orientTile(t: Float64Array, o: number): Float64Array {
  const out = new Float64Array(256);
  for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
      let sx = o & 4 ? y : x;
      let sy = o & 4 ? x : y;
      if (o & 1) sx = P - 1 - sx;
      if (o & 2) sy = P - 1 - sy;
      out[y * P + x] = t[sy * P + sx];
    }
  }
  return out;
}

export function googleTileMatch(
  px: Pixels,
  tpl: GoogleTemplate = DEFAULT_TEMPLATE,
): GoogleMatch | undefined {
  let best: GoogleMatch | undefined;
  for (const m of googleTileScan(px, tpl)) {
    if (
      !best ||
      RANK.indexOf(m.level) > RANK.indexOf(best.level) ||
      (m.level === best.level && m.p < best.p)
    )
      best = m;
  }
  return best;
}

export function googleTileEvidence(px: Pixels): Evidence[] {
  const m = googleTileMatch(px);
  if (!m || m.level === 'none') return [];
  const values = `位相一致 ${m.sc.toFixed(1)}σ・整合フィルタ ${m.lc.toFixed(1)}σ`;
  const turn = m.orient ? orientationLabel(m.orient) : '';
  const enlarged = m.kind === 'resized' && m.width < px.width;
  const from = m.orient && m.orient & 4 ? `${m.height}×${m.width}` : `${m.width}×${m.height}`;
  const how = [
    m.kind === 'resized'
      ? `元の解像度 ${from} から ${px.width}×${px.height} に${enlarged ? '拡大' : '縮小'}保存されたものとして照合`
      : '',
    m.kind === 'anchored'
      ? '画像サイズは 2K 系ではないが、左上を原点として照合。右や下だけを切り落とした画像にあたる'
      : '',
    m.kind === 'cropped' && m.shift
      ? `原寸のまま切り抜かれたものとして、パターンの原点を 16×16 通り探して照合。原点のずれは横 ${m.shift[1]}・縦 ${m.shift[0]} 画素`
      : '',
    turn ? `${turn}された画像として、向きを戻して照合` : '',
  ]
    .filter(Boolean)
    .join('・');
  const paren = how ? ` (${how})` : '';
  const tag =
    m.kind === 'resized'
      ? enlarged
        ? '・拡大保存'
        : '・縮小保存'
      : m.kind === 'anchored' || m.kind === 'cropped'
        ? '・切り抜き'
        : '';
  const counted =
    m.kind === 'cropped' ? '探した原点の数を含む' : `試した解像度${turn ? 'と向き' : ''}の数を含む`;
  if (m.level === 'hint') {
    return [
      {
        id: 'gridprint-google-hint',
        category: 'statistical',
        title: `Google 画像生成の 16px 固定パターンに弱い一致 (${values}・判定基準には届かず)`,
        detail:
          `Gemini (2K 系) の出力に共通する 16 ピクセル周期のパターンと、弱く一致しています${paren}。パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(m.p)} で、` +
          '誤って疑いをかけないための判定基準 (偶然の確率が 2 万分の 1 以下) には届きません。実写を縮小した対照でも数百枚に 1 枚がこの表示になります。' +
          'Google の生成画像が再圧縮・縮小された場合にもこの程度の値になりますが、これだけでは AI 生成とは言えません。',
        strength: 'weak',
        direction: 'ai',
      },
    ];
  }
  return [
    {
      id: 'gridprint-google',
      category: 'watermark',
      title: `Google 画像生成の 16px 固定パターンと一致 (${values}${tag}${turn ? `・${turn}` : ''})`,
      detail:
        `Gemini (Nano Banana Pro など 2K 系) の出力に共通する 16 ピクセル周期の微小パターンが、この画像の高域残差に見つかりました${paren}。メタデータを削除しても、JPEG で再圧縮しても残ります。` +
        '性質の違う 2 つの統計量 (成分ごとの位相の一致と、パターンの形そのものとの整合フィルタ) を、この画像自身から作った「パターンだけを消した偽タイル」でのばらつきで較正し、両方が基準を超えたときだけ一致とします。' +
        `パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(m.p)} です (実写・他社の生成 AI の対照での実測に当てはめた見積もり。${counted})。` +
        (m.level === 'definitive'
          ? '実写・他社の生成 AI の対照 3,400 枚あまり (評価 1 万 5 千件あまり) では、2 つの統計量が同時に高くなった例は、向きを変えた仮説を含めても 整合フィルタ 5.4σ・位相一致 3.8σ までで、この水準 (6.5σ・4.5σ 以上) に届いた例はありません。'
          : 'Google 製と確認できた 2K 系の実画像の 1 枚抜き検証では、無加工で 17 枚中 14 枚、JPEG 品質 75 で 14 枚中 6 枚が判定基準を満たしました。') +
        (m.kind === 'cropped'
          ? '原点を探す場合は、他社の生成モデルの格子が特定の位置でだけ似ることがあるので、基準を厳しくし、表示する水準も 1 段下げています。'
          : '') +
        '大きく切り抜かれた画像や、約 1 メガピクセルの出力など別系統の Google 画像は判定できません。SynthID のペイロードを読んだわけではなく、生成パイプラインの指紋です。',
      strength:
        m.level === 'definitive' ? 'definitive' : m.level === 'strong' ? 'strong' : 'moderate',
      direction: 'ai',
      provider: 'Google (Gemini / Imagen)',
      raw: `仮説: ${m.kind}, 内部解像度 ${m.width}×${m.height}, 試した数 ${m.tested}${m.orient ? `, 向き ${m.orient}` : ''}${m.shift ? `, 原点 (${m.shift[1]}, ${m.shift[0]})` : ''}`,
    },
  ];
}
