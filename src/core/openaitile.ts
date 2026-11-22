import { fft2dRect } from './fft';
import { gaussianBlur } from './lattice';
import { PhaseTest, oneIn, searchTail, upperTail, type PhaseInput } from './phasetest';
import type { Evidence, LocalMap, Pixels } from './types';

// prettier-ignore
const TEMPLATE = Float64Array.from([
  0.0766, 0.0278, 0.0903, -0.0457, 0.0495, 0.0315, 0.1281, -0.0425, 0.0811, 0.0406, 0.0936, -0.0524, 0.0423, 0.0219, 0.1276, -0.0271,
  0.0094, -0.1052, -0.0044, -0.0711, -0.0057, -0.1012, -0.0022, -0.0727, -0.0113, -0.1037, 0.0048, -0.0765, -0.0195, -0.1106, -0.002, -0.0463,
  0.1324, -0.0292, 0.0503, 0.014, 0.1071, -0.0176, 0.0675, 0.0003, 0.1079, -0.0497, 0.0416, 0.0045, 0.0911, -0.0433, 0.0493, 0.014,
  0.0189, -0.041, -0.013, -0.0915, 0.0242, -0.0268, 0.0167, -0.101, -0.0022, -0.0621, -0.0311, -0.1032, 0.0057, -0.0564, -0.0135, -0.1028,
  0.0446, 0.0022, 0.0945, -0.0337, 0.0616, 0.0374, 0.1205, -0.0485, 0.0389, 0.0083, 0.0985, -0.0457, 0.0456, 0.0137, 0.0972, -0.0526,
  -0.0067, -0.1165, -0.0013, -0.0418, -0.0094, -0.0777, 0.0244, -0.0583, 0.0181, -0.0886, 0.0134, -0.0421, -0.0243, -0.0996, 0.0221, -0.0622,
  0.1257, -0.0296, 0.073, 0.0301, 0.1211, -0.0389, 0.0529, 0.0242, 0.14, -0.0106, 0.0747, 0.0226, 0.1105, -0.033, 0.0677, 0.034,
  0.032, -0.0454, -0.0177, -0.0842, -0.0052, -0.0673, -0.0056, -0.1183, 0.0178, -0.0321, -0.0129, -0.109, -0.0028, -0.0527, -0.0092, -0.094,
  0.0721, 0.0262, 0.0881, -0.0518, 0.0342, 0.021, 0.1341, -0.0472, 0.0685, 0.0333, 0.0957, -0.038, 0.0548, 0.0233, 0.1198, -0.0405,
  -0.0078, -0.1128, -0.0012, -0.088, -0.026, -0.1, 0.0097, -0.0511, -0.0122, -0.1207, 0.0085, -0.0597, -0.0079, -0.1032, -0.0125, -0.0632,
  0.1151, -0.03, 0.0607, 0.007, 0.0823, -0.0365, 0.0575, 0.0126, 0.1075, -0.0465, 0.0605, 0.0244, 0.1032, -0.035, 0.0414, 0.0013,
  0.0201, -0.0308, 0.0037, -0.0812, 0.002, -0.0598, -0.0021, -0.1024, 0.0111, -0.056, -0.02, -0.0729, 0.0209, -0.0549, -0.0071, -0.1029,
  0.0621, 0.0304, 0.1213, -0.022, 0.0419, 0.0095, 0.1021, -0.0463, 0.044, -0.0015, 0.0933, -0.0337, 0.0438, 0.0132, 0.0938, -0.0476,
  0.0139, -0.0835, 0.0159, -0.0401, -0.0135, -0.0901, 0.0326, -0.0495, 0.0037, -0.1062, -0.0027, -0.0571, -0.0216, -0.0966, 0.0211, -0.0503,
  0.1277, -0.0206, 0.0659, 0.0234, 0.1199, -0.0231, 0.0724, 0.0344, 0.126, -0.0271, 0.0565, 0.0097, 0.1152, -0.0267, 0.0688, 0.0334,
  0.028, -0.0516, -0.0198, -0.0963, 0.0024, -0.0389, 0.0029, -0.1003, 0.0319, -0.0422, -0.0236, -0.1044, -0.0011, -0.0434, 0.0003, -0.0945,
]);

const P = 16;
const BLOCK = 256;

const MAX_SIDE = 2048;

function removePeriod2(t: Float64Array): Float64Array {
  const base = [0, 0, 0, 0];
  for (let k = 0; k < 256; k++) base[((k >> 4) & 1) * 2 + (k & 1)] += t[k] / 64;
  return t.map((v, k) => v - base[((k >> 4) & 1) * 2 + (k & 1)]);
}
const TEMPLATE2 = removePeriod2(TEMPLATE);

function antisymmetric(t: Float64Array): Float64Array {
  let mean = 0;
  for (let k = 0; k < 256; k++) mean += t[k] / 256;
  return t.map((v, k) => {
    const y = k >> 4;
    const x = k & 15;
    return (
      v -
      mean -
      (v + t[y * P + (15 - x)] + t[(15 - y) * P + x] + t[(15 - y) * P + (15 - x)] - 4 * mean) / 4
    );
  });
}
const TEMPLATE_A = antisymmetric(TEMPLATE);
const TEMPLATE2_A = antisymmetric(TEMPLATE2);

function corrPlain(a: Float64Array, b: Float64Array): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let k = 0; k < a.length; k++) {
    ab += a[k] * b[k];
    aa += a[k] * a[k];
    bb += b[k] * b[k];
  }
  return aa > 1e-12 && bb > 1e-12 ? ab / Math.sqrt(aa * bb) : 0;
}

export const openaiTemplate = (): Float64Array => Float64Array.from(TEMPLATE);

function corrShifted(t: Float64Array, tpl: Float64Array, dy: number, dx: number): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  let ma = 0;
  for (let k = 0; k < 256; k++) ma += t[k] / 256;
  for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
      const a = t[y * P + x] - ma;
      const b = tpl[((y + P - dy) % P) * P + ((x + P - dx) % P)];
      ab += a * b;
      aa += a * a;
      bb += b * b;
    }
  }
  return aa > 1e-12 ? ab / Math.sqrt(aa * bb) : 0;
}

interface Geometry {
  sx: number;
  sy: number;

  ox: number;
  oy: number;
}

type Region = readonly [x0: number, y0: number, x1: number, y1: number];

export const ORIENTATIONS = [1, 2, 3, 4, 5, 6, 7] as const;

export function orientationLabel(o: number): string {
  return o === 1
    ? '左右反転'
    : o === 2
      ? '上下反転'
      : o === 3
        ? '180° 回転'
        : o === 5 || o === 6
          ? '90° 回転'
          : '90° 回転 + 反転';
}

function orientInto<T extends Float32Array | Uint8ClampedArray | Uint8Array>(
  src: T,
  out: T,
  w: number,
  h: number,
  o: number,
  n: number,
): T {
  const ow = o & 4 ? h : w;
  const oh = o & 4 ? w : h;
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let sx = o & 4 ? y : x;
      let sy = o & 4 ? x : y;
      if (o & 1) sx = w - 1 - sx;
      if (o & 2) sy = h - 1 - sy;
      const d = (y * ow + x) * n;
      const i = (sy * w + sx) * n;
      for (let k = 0; k < n; k++) out[d + k] = src[i + k];
    }
  }
  return out;
}

function orientArray(src: Float32Array, w: number, h: number, o: number): Float32Array {
  return orientInto(src, new Float32Array(src.length), w, h, o, 1);
}

export function orientPixels(px: Pixels, o: number): Pixels {
  const data = orientInto(
    px.data,
    new Uint8ClampedArray(px.data.length),
    px.width,
    px.height,
    o,
    4,
  );
  return { width: o & 4 ? px.height : px.width, height: o & 4 ? px.width : px.height, data };
}

class Residual {
  readonly w: number;
  readonly h: number;

  readonly natural: Geometry;

  readonly fullW: number;
  readonly fullH: number;
  private readonly chans: (Float32Array | undefined)[] = [];
  private readonly energy: number[] = [];
  private readonly px?: Pixels;

  private readonly parent?: { r: Residual; o: number };

  constructor(src: Pixels | { r: Residual; o: number }) {
    if ('data' in src) {
      this.px = src;
      this.w = Math.min(src.width, MAX_SIDE);
      this.h = Math.min(src.height, MAX_SIDE);
      this.fullW = src.width;
      this.fullH = src.height;
    } else {
      this.parent = src;
      const swap = (src.o & 4) !== 0;
      this.w = swap ? src.r.h : src.r.w;
      this.h = swap ? src.r.w : src.r.h;
      this.fullW = swap ? src.r.fullH : src.r.fullW;
      this.fullH = swap ? src.r.fullW : src.r.fullH;
    }
    this.natural = {
      sx: this.fullW / (this.fullW - (this.fullW % P)),
      sy: this.fullH / (this.fullH - (this.fullH % P)),
      ox: 0,
      oy: 0,
    };
  }

  get whole(): boolean {
    return this.w === this.fullW && this.h === this.fullH;
  }

  channel(ch: number): Float32Array {
    const cached = this.chans[ch];
    if (cached) return cached;
    if (this.parent) {
      const { r, o } = this.parent;
      const out = orientArray(r.channel(ch), r.w, r.h, o);
      this.energy[ch] = r.energy[ch];
      return (this.chans[ch] = out);
    }
    const { w, h } = this;
    const d = this.px!.data;
    const stride = this.px!.width;
    const v = new Float64Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * stride + x) * 4;
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        v[y * w + x] = ch === 0 ? lum : ch === 1 ? d[i + 2] - lum : d[i] - lum;
      }
    }
    const blur = gaussianBlur(v, w, h, 2);
    const out = new Float32Array(w * h);
    let e = 0;
    for (let i = 0; i < w * h; i++) {
      const r = Math.max(-2, Math.min(2, v[i] - blur[i]));
      out[i] = r;
      e += r * r;
    }
    this.energy[ch] = e / (w * h);
    return (this.chans[ch] = out);
  }

  get res(): Float32Array {
    return this.channel(0);
  }

  tile(g: Geometry, region: Region = [0, 0, this.w, this.h], ch = 0): Float64Array {
    const [x0, y0, x1, y1] = region;
    const res = this.channel(ch);
    const xi = new Uint8Array(x1 - x0);
    for (let x = x0; x < x1; x++) xi[x - x0] = Math.floor((x + 0.5 + g.ox) / g.sx) % P;
    const t = new Float64Array(256);
    const n = new Float64Array(256);
    for (let y = y0; y < y1; y++) {
      const row = (Math.floor((y + 0.5 + g.oy) / g.sy) % P) * P;
      const off = y * this.w;
      for (let x = x0; x < x1; x++) {
        t[row + xi[x - x0]] += res[off + x];
        n[row + xi[x - x0]]++;
      }
    }
    return t.map((v, k) => (n[k] ? v / n[k] : 0));
  }

  phaseInput(g: Geometry, channels: readonly number[], regions?: readonly Region[]): PhaseInput {
    const list = regions ?? [[0, 0, this.w, this.h] as Region];
    const pixels = list.reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0) * (y1 - y0), 0);
    const tiles: (Float64Array | undefined)[] = [];
    const sigma: number[] = [];
    for (const ch of channels) {
      const acc = new Float64Array(256);
      for (const r of list) {
        const t = this.tile(g, r, ch);
        const wgt = ((r[2] - r[0]) * (r[3] - r[1])) / pixels;
        for (let k = 0; k < 256; k++) acc[k] += t[k] * wgt;
      }
      tiles[ch] = acc;
      sigma[ch] = Math.sqrt(this.energy[ch] / pixels);
    }
    return { tiles, sigma, sx: g.sx, sy: g.sy };
  }

  profile(axis: 'x' | 'y'): Float64Array {
    const { w, h } = this;
    const res = this.res;
    const out = new Float64Array(axis === 'x' ? w : h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) out[axis === 'x' ? x : y] += res[y * w + x];
    return out;
  }
}

const PHASE_MIN = 4.5;

const PHASE_SUPPORTED_MIN = 3.3;

const PHASE_HINT = 4.0;

const CROP_TILE_MIN = 4.2;

const SEARCH_MIN = 5.5;
const SEARCH_HINT = 5.0;

const RESIZE_FIXED_MIN = 4.7;
const RESIZE_FIXED_HINT = 4.3;

const DECOY_MIN = 4;

const DEFINITIVE_MIN = 5.5;

const NATURAL_TRIALS = 4;

const CROP_SEARCHES = 4;

const RESIZE_TRIALS = 24;

const RESIZE_SEARCHES = 6;
const RESIZE_SEARCH_MIN = 5.25;
const RESIZE_SEARCH_HINT = 4.9;

const Y_ONLY = [0] as const;
const ALL_CH = [0, 1, 2] as const;

function phaseFixed(r: Residual, g: Geometry): { y: number; all: number; best: number } {
  const input = r.phaseInput(g, ALL_CH);
  const y = new PhaseTest(input, Y_ONLY).fixed();
  const all = new PhaseTest(input, ALL_CH).fixed();
  return { y, all, best: Math.max(y, all) };
}

function phaseSearch(
  r: Residual,
  g: Geometry,
  regions?: readonly Region[],
): { s: number; test: PhaseTest } {
  const input = r.phaseInput(g, ALL_CH, regions);
  const ty = new PhaseTest(input, Y_ONLY);
  const ta = new PhaseTest(input, ALL_CH);
  const sy = ty.search();
  const sa = ta.search();
  return sa >= sy ? { s: sa, test: ta } : { s: sy, test: ty };
}

export function estimateScale(profile: Float64Array): number | undefined {
  const n = profile.length;
  const power = (f: number) => {
    let re = 0;
    let im = 0;
    const w = 2 * Math.PI * f;
    for (let x = 0; x < n; x++) {
      re += profile[x] * Math.cos(w * x);
      im += profile[x] * Math.sin(w * x);
    }
    return re * re + im * im;
  };
  const lo = Math.ceil(0.46 * n);
  const hi = Math.floor(n / 2);
  const vals: number[] = [];
  let best = lo;
  for (let k = lo; k <= hi; k++) {
    vals.push(power(k / n));
    if (vals[k - lo] > vals[best - lo]) best = k;
  }
  const sorted = vals.slice().sort((a, b) => a - b);
  if (vals[best - lo] < 40 * (sorted[sorted.length >> 1] + 1e-12)) return undefined;

  let f = best / n;
  let pf = vals[best - lo];
  for (let i = -40; i <= 40; i++) {
    const cand = Math.min(0.5, (best + i / 40) / n);
    const p = power(cand);
    if (p > pf) {
      pf = p;
      f = cand;
    }
  }
  return 0.5 / f;
}

function refineScale(profile: Float64Array, s: number): number {
  const n = profile.length;
  let best = s;
  let bestP = -1;
  for (let i = -125; i <= 125; i++) {
    const sc = s * (1 + i * 2e-5);
    let p = 0;
    for (const j of [2, 4, 6, 8]) {
      const f = j / (16 * sc);
      if (f > 0.5) continue;

      const cw = Math.cos(2 * Math.PI * f);
      const sw = Math.sin(2 * Math.PI * f);
      let cr = 1;
      let ci = 0;
      let re = 0;
      let im = 0;
      for (let x = 0; x < n; x++) {
        re += profile[x] * cr;
        im -= profile[x] * ci;
        const t = cr * cw - ci * sw;
        ci = cr * sw + ci * cw;
        cr = t;
      }
      p += re * re + im * im;
    }
    if (p > bestP) {
      bestP = p;
      best = sc;
    }
  }
  return best;
}

export type Trace = Record<string, number>;

export type MatchRule = 'tile' | 'antisymmetric' | 'phase';

interface Match extends Geometry {
  corr2: number;

  corr: number;
  dy: number;
  dx: number;
  cropped: boolean;

  rule: MatchRule;

  sigma: number;

  upscale?: number;
}

export interface Hint {
  sigma: number;

  p: number;
  kind: 'natural' | 'cropped' | 'resized';
}

function bestShift(
  t: Float64Array,
  minRaw: number,
): { corr2: number; corr: number; dy: number; dx: number } | undefined {
  const t2 = removePeriod2(t);
  let best: { corr2: number; corr: number; dy: number; dx: number } | undefined;
  for (let dy = 0; dy < P; dy++) {
    for (let dx = 0; dx < P; dx++) {
      const c2 = corrShifted(t2, TEMPLATE2, dy, dx);
      if (best && c2 <= best.corr2) continue;
      const c = corrShifted(t, TEMPLATE, dy, dx);
      if (c >= minRaw) best = { corr2: c2, corr: c, dy, dx };
    }
  }
  return best;
}

export function boxReduce(px: Pixels, k: number): Pixels {
  const w = Math.floor(px.width / k);
  const h = Math.floor(px.height / k);
  const data = new Uint8ClampedArray(w * h * 4);
  const acc = new Float64Array(w * 4);
  for (let y = 0; y < h; y++) {
    acc.fill(0);
    for (let dy = 0; dy < k; dy++) {
      const row = (y * k + dy) * px.width * 4;
      for (let x = 0; x < w * k; x++) {
        const o = Math.floor(x / k) * 4;
        acc[o] += px.data[row + x * 4];
        acc[o + 1] += px.data[row + x * 4 + 1];
        acc[o + 2] += px.data[row + x * 4 + 2];
        acc[o + 3] += px.data[row + x * 4 + 3];
      }
    }

    for (let i = 0; i < w * 4; i++) data[y * w * 4 + i] = acc[i] / (k * k);
  }
  return { width: w, height: h, data };
}

function matchNatural(
  r: Residual,
  trace?: Trace,
  tag = 'nat',
  margin = 0,
): { match?: Match; hint?: Hint } {
  const g = r.natural;
  const t0 = r.tile(g);
  const c0 = corrShifted(removePeriod2(t0), TEMPLATE2, 0, 0);
  const r0 = corrShifted(t0, TEMPLATE, 0, 0);
  const ph = phaseFixed(r, g);
  const a = corrPlain(antisymmetric(t0), TEMPLATE_A);
  const b = corrPlain(antisymmetric(removePeriod2(t0)), TEMPLATE2_A);
  if (trace)
    Object.assign(trace, {
      [`${tag}.c0`]: c0,
      [`${tag}.r0`]: r0,
      [`${tag}.a`]: a,
      [`${tag}.b`]: b,
      [`${tag}.y`]: ph.y,
      [`${tag}.all`]: ph.all,
    });
  const base = { ...g, dy: 0, dx: 0, cropped: false, sigma: ph.best };
  if (ph.best >= PHASE_SUPPORTED_MIN + margin) {
    if ((c0 >= 0.4 && r0 >= 0.5) || c0 >= 0.5)
      return { match: { ...base, corr2: c0, corr: r0, rule: 'tile' } };
    if (a >= 0.3 && b >= 0.22)
      return { match: { ...base, corr2: b, corr: a, rule: 'antisymmetric' } };
  }
  if (ph.best >= PHASE_MIN + margin)
    return { match: { ...base, corr2: c0, corr: r0, rule: 'phase' } };
  return {
    hint:
      ph.best >= PHASE_HINT + margin
        ? { sigma: ph.best, p: upperTail(ph.best) * NATURAL_TRIALS, kind: 'natural' }
        : undefined,
  };
}

function matchCropped(
  r: Residual,
  trace?: Trace,
  tag = 'crop',
  margin = 0,
): { match?: Match; hint?: Hint } {
  const ex = estimateScale(r.profile('x'));
  const ey = estimateScale(r.profile('y'));
  const geoms: Geometry[] = [r.natural];
  if (ex || ey) geoms.push({ sx: ex ?? r.natural.sx, sy: ey ?? r.natural.sy, ox: 0, oy: 0 });

  let best: (Geometry & { corr2: number; corr: number; dy: number; dx: number }) | undefined;
  for (const g0 of geoms) {
    for (const ox of [0, 0.5]) {
      for (const oy of [0, 0.5]) {
        const g = { ...g0, ox: ox * g0.sx, oy: oy * g0.sy };
        const s = bestShift(r.tile(g), 0.5);
        if (s && s.corr2 >= 0.45 && (!best || s.corr2 > best.corr2)) best = { ...g, ...s };
      }
    }
  }
  if (best) {
    const ps = phaseSearch(r, best);
    if (trace) Object.assign(trace, { [`${tag}.tile2`]: best.corr2, [`${tag}.tileS`]: ps.s });
    if (ps.s >= CROP_TILE_MIN + margin)
      return { match: { ...best, cropped: true, rule: 'tile', sigma: ps.s } };
  }

  let top: { s: number; test: PhaseTest; g: Geometry } | undefined;
  for (const g of geoms) {
    const ps = phaseSearch(r, g);
    if (!top || ps.s > top.s) top = { ...ps, g };
  }
  if (!top) return {};
  if (trace && !margin)
    Object.assign(trace, { [`${tag}.s`]: top.s, [`${tag}.z`]: top.test.searchWithDecoys().z });
  else if (trace) trace[`${tag}.s`] = top.s;
  if (top.s >= SEARCH_MIN + margin && top.test.searchWithDecoys().z >= DECOY_MIN) {
    return {
      match: {
        ...top.g,
        corr2: 0,
        corr: 0,
        dy: 0,
        dx: 0,
        cropped: true,
        rule: 'phase',
        sigma: top.s,
      },
    };
  }
  return {
    hint:
      top.s >= SEARCH_HINT + margin
        ? { sigma: top.s, p: searchTail(top.s) * CROP_SEARCHES, kind: 'cropped' }
        : undefined,
  };
}

const TPL_F = (() => {
  const re = new Float64Array(256);
  const im = new Float64Array(256);
  for (let a = 0; a < P; a++) {
    for (let b = 0; b < P; b++) {
      for (let y = 0; y < P; y++) {
        for (let x = 0; x < P; x++) {
          const ang = (-2 * Math.PI * (a * y + b * x)) / P;
          re[a * P + b] += TEMPLATE[y * P + x] * Math.cos(ang);
          im[a * P + b] += TEMPLATE[y * P + x] * Math.sin(ang);
        }
      }
    }
  }
  return { re, im };
})();

const usable = (a: number, b: number) =>
  !(a === 0 && b === 0) && !(Math.abs(a) % 8 === 0 && Math.abs(b) % 8 === 0);

const LOG_STEP = 1.5e-4;
const SCALES = (() => {
  const out: number[] = [];
  for (let l = Math.log(0.38); l < Math.log(2.2); l += LOG_STEP) out.push(Math.exp(l));
  return out;
})();
const COS64 = Float64Array.from({ length: 64 }, (_, i) => Math.cos((2 * Math.PI * i) / 64));
const SIN64 = Float64Array.from({ length: 64 }, (_, i) => Math.sin((2 * Math.PI * i) / 64));

export interface LatticeMatch {
  corr: number;

  components: number;
  sx: number;
  sy: number;
}

export function latticeCandidates(
  res: ArrayLike<number>,
  w: number,
  h: number,
  top = 6,
): LatticeMatch[] {
  const cw = Math.min(w, 2048);
  const ch = Math.min(h, 2048);
  const x0 = (w - cw) >> 1;
  const y0 = (h - ch) >> 1;
  const mx = 2 ** Math.ceil(Math.log2(cw));
  const my = 2 ** Math.ceil(Math.log2(ch));
  const re = new Float64Array(mx * my);
  const im = new Float64Array(mx * my);
  let mean = 0;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) mean += res[(y0 + y) * w + x0 + x];
  mean /= cw * ch;
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) re[y * mx + x] = res[(y0 + y) * w + x0 + x] - mean;
  fft2dRect(re, im, mx, my, ch);

  const candidates = (m: number, n: number, at: (k: number) => number): number[] => {
    const half = m >> 1;
    const pw = Float64Array.from({ length: half + 1 }, (_, k) => at(k));
    const span = Math.round((24 * m) / n);
    const z = new Float64Array(half + 1);
    const buf: number[] = new Array(25);
    for (let k = 0; k <= half; k++) {
      for (let i = 0; i < 25; i++)
        buf[i] = pw[Math.min(half, Math.max(0, k - span + Math.round((i * 2 * span) / 24)))];
      buf.sort((a, b) => a - b);
      z[k] = pw[k] / (buf[12] / Math.LN2 + 1e-20);
    }
    const score = SCALES.map((sc) => {
      let v = 0;
      for (const j of [2, 4, 6, 8]) {
        const f = j / (16 * sc);
        if (f < 0.49) v += Math.min(80, z[Math.min(half, Math.round(f * m))]);
      }
      return v;
    });
    const order = score.map((_, i) => i).sort((a, b) => score[b] - score[a]);
    const picked: number[] = [];
    for (const i of order) {
      if (picked.every((p) => Math.abs(p - i) > 6)) picked.push(i);
      if (picked.length >= 150) break;
    }
    return [...picked.map((i) => SCALES[i]), 1];
  };
  const cx = candidates(mx, cw, (k) => re[k] ** 2 + im[k] ** 2);
  const cy = candidates(my, ch, (k) => re[k * mx] ** 2 + im[k * mx] ** 2);

  const ar = new Float64Array(256);
  const ai = new Float64Array(256);
  const br = new Float64Array(256);
  const bi = new Float64Array(256);
  const used = new Uint8Array(256);

  const evaluate = (sx: number, sy: number, fine: number): { corr: number; n: number } => {
    let n = 0;
    let na = 0;
    let nb = 0;
    used.fill(0);
    for (let a = -8; a < 8; a++) {
      for (let b = -8; b < 8; b++) {
        if (!usable(a, b)) continue;
        const fy = a / (16 * sy);
        const fx = b / (16 * sx);
        if (Math.abs(fy) > 0.47 || Math.abs(fx) > 0.47) continue;
        const k = ((a + 16) % 16) * 16 + ((b + 16) % 16);
        const src = ((Math.round(fy * my) + my) % my) * mx + ((Math.round(fx * mx) + mx) % mx);

        ar[k] = re[src] * TPL_F.re[k] + im[src] * TPL_F.im[k];
        ai[k] = im[src] * TPL_F.re[k] - re[src] * TPL_F.im[k];
        na += re[src] ** 2 + im[src] ** 2;
        nb += TPL_F.re[k] ** 2 + TPL_F.im[k] ** 2;
        used[k] = 1;
        n++;
      }
    }
    if (n < 24 || na < 1e-12) return { corr: 0, n };
    const steps = 16 * fine;
    let best = -Infinity;
    if (fine === 1) {
      for (let a = 0; a < 16; a++) {
        for (let v = 0; v < 16; v++) {
          let r = 0;
          let i = 0;
          for (let b = 0; b < 16; b++) {
            const k = a * 16 + b;
            if (!used[k]) continue;
            const ph = ((b * v) & 15) * 4;
            r += ar[k] * COS64[ph] - ai[k] * SIN64[ph];
            i += ar[k] * SIN64[ph] + ai[k] * COS64[ph];
          }
          br[a * 16 + v] = r;
          bi[a * 16 + v] = i;
        }
      }
      for (let u = 0; u < 16; u++) {
        for (let v = 0; v < 16; v++) {
          let sum = 0;
          for (let a = 0; a < 16; a++) {
            const ph = ((a * u) & 15) * 4;
            sum += br[a * 16 + v] * COS64[ph] - bi[a * 16 + v] * SIN64[ph];
          }
          if (sum > best) best = sum;
        }
      }
      return { corr: best / Math.sqrt(na * nb), n };
    }
    for (let u = 0; u < steps; u++) {
      for (let v = 0; v < steps; v++) {
        let sum = 0;
        for (let a = -8; a < 8; a++) {
          for (let b = -8; b < 8; b++) {
            const k = ((a + 16) % 16) * 16 + ((b + 16) % 16);
            if (!used[k]) continue;
            const ph = (((a * u + b * v) % steps) + steps) % steps;
            sum += ar[k] * COS64[(ph * 64) / steps] - ai[k] * SIN64[(ph * 64) / steps];
          }
        }
        if (sum > best) best = sum;
      }
    }
    return { corr: best / Math.sqrt(na * nb), n };
  };

  const coarse: LatticeMatch[] = [];
  for (const sx of cx) {
    for (const sy of cy) {
      if (Math.abs(Math.log(sy / sx)) > 0.017) continue;
      const e = evaluate(sx, sy, 1);
      if (e.n >= 24) coarse.push({ corr: e.corr, components: e.n, sx, sy });
    }
  }
  coarse.sort((a, b) => b.corr - a.corr);

  const picked: LatticeMatch[] = [];
  for (const c of coarse) {
    if (
      picked.every(
        (p) => Math.abs(Math.log(p.sx / c.sx)) > 0.004 || Math.abs(Math.log(p.sy / c.sy)) > 0.004,
      )
    )
      picked.push(c);
    if (picked.length >= top) break;
  }
  if (picked.length)
    picked[0] = { ...picked[0], corr: evaluate(picked[0].sx, picked[0].sy, 4).corr };
  return picked;
}

const TILT_N = 1024;
const TILT_MIN_SIDE = 384;

const TILT_MAX = (15 * Math.PI) / 180;
const TILT_STEP = (0.05 * Math.PI) / 180;

export const LATTICE_TILT_MIN_ANGLE = (0.2 * Math.PI) / 180;

const TILT_SCALES = (() => {
  const out: number[] = [];
  for (let l = Math.log(0.995); l < Math.log(1.26); l += LOG_STEP) out.push(Math.exp(l));
  return out;
})();
const TILT_HARMONICS = [2, 4, 6, 8] as const;

const TILT_F_MAX = 0.5 + 1e-9;

const TILT_BINS = (() => {
  const out = new Int16Array(TILT_SCALES.length * TILT_HARMONICS.length).fill(-1);
  TILT_SCALES.forEach((sc, i) => {
    TILT_HARMONICS.forEach((j, n) => {
      const f = j / (16 * sc);
      if (f < TILT_F_MAX) out[i * TILT_HARMONICS.length + n] = Math.round(f * TILT_N);
    });
  });
  return out;
})();

const TILT_CAP = 80;

const TILT_BIN_USED = (() => {
  const out = new Uint8Array((TILT_N >> 1) + 1);
  for (const k of TILT_BINS) if (k >= 0) out[k] = 1;
  return out;
})();
const TILT_BIN_MIN = TILT_BIN_USED.indexOf(1);

export const LATTICE_TILT_MIN = 80;

const TILT_FINE = {
  theta: (0.15 * Math.PI) / 180,
  thetaStep: (0.01 * Math.PI) / 180,
  scale: 0.004,
  scaleStep: 0.0004,
} as const;

export interface LatticeTilt {
  theta: number;

  t: number;

  ok: boolean;

  rawTheta: number;
}

const TILT_CANDIDATES = 3;
const TILT_COARSE = 6;
const TILT_APART = (0.3 * Math.PI) / 180;

const TILT_CLIMB = 6;

export function latticeTilt(
  luma: ArrayLike<number>,
  w: number,
  h: number,
  force = false,
  max = TILT_MAX,
  from = LATTICE_TILT_MIN_ANGLE,
): LatticeTilt[] {
  const N = TILT_N;
  const cw = Math.min(w, N);
  const ch = Math.min(h, N);
  if (Math.min(cw, ch) < TILT_MIN_SIDE) return [];
  const x0 = (w - cw) >> 1;
  const y0 = (h - ch) >> 1;
  const crop = new Float64Array(cw * ch);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) crop[y * cw + x] = luma[(y0 + y) * w + x0 + x];
  const blur = gaussianBlur(crop, cw, ch, 2);
  const re = new Float64Array(N * N);
  const im = new Float64Array(N * N);
  let mean = 0;
  for (let i = 0; i < cw * ch; i++) {
    crop[i] = Math.max(-2, Math.min(2, crop[i] - blur[i]));
    mean += crop[i];
  }
  mean /= cw * ch;

  const wx = Float64Array.from(
    { length: cw },
    (_, x) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (x + 0.5)) / cw),
  );
  const wy = Float64Array.from(
    { length: ch },
    (_, y) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (y + 0.5)) / ch),
  );
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) re[y * N + x] = (crop[y * cw + x] - mean) * wx[x] * wy[y];
  }
  fft2dRect(re, im, N, N, ch);
  const pw = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) pw[i] = re[i] * re[i] + im[i] * im[i];

  const half = N >> 1;
  const prof = new Float64Array(half + 1);
  const med = new Float64Array(half + 1);
  const z = new Float64Array(half + 1);
  const win = new Float64Array(9);

  const line = (c: number, s: number, span: number): void => {
    for (let k = 0; k <= half; k++)
      prof[k] = pw[((Math.round(k * s) + N) % N) * N + ((Math.round(k * c) + N) % N)];

    for (let k = TILT_BIN_MIN; k <= half; k++) {
      if (!TILT_BIN_USED[k]) continue;

      const lo = Math.min(Math.max(0, k - span), Math.max(0, half - 2 * span));
      for (let i = 0; i < 9; i++) {
        const v = prof[Math.min(half, lo + Math.round((i * 2 * span) / 8))];
        let j = i;
        while (j > 0 && win[j - 1] > v) {
          win[j] = win[j - 1];
          j--;
        }
        win[j] = v;
      }
      med[k] = win[4] / Math.LN2 + 1e-20;
      z[k] = Math.min(TILT_CAP, prof[k] / med[k]);
    }
  };

  const H = TILT_HARMONICS.length;
  const scan = (): { v: number; i: number } => {
    let best = { v: 0, i: 0 };
    for (let i = 0; i < TILT_SCALES.length; i++) {
      let v = 0;
      for (let n = 0; n < H; n++) {
        const k = TILT_BINS[i * H + n];
        if (k >= 0) v += z[k];
      }
      if (v > best.v) best = { v, i };
    }
    return best;
  };
  const spanX = Math.round((24 * N) / cw);
  const spanY = Math.round((24 * N) / ch);

  const coarse: { t: number; theta: number; ix: number; iy: number }[] = [];
  const nth = Math.round(max / TILT_STEP);
  for (let it = -nth; it <= nth; it++) {
    const th = it * TILT_STEP;
    if (Math.abs(th) < from) continue;
    const c = Math.cos(th);
    const s = Math.sin(th);
    line(c, s, spanX);
    const a = scan();
    line(-s, c, spanY);
    const b = scan();
    coarse.push({ t: a.v + b.v, theta: th, ix: a.i, iy: b.i });
  }

  coarse.sort((a, b) => b.t - a.t);
  const picked: typeof coarse = [];
  for (const c of coarse) {
    if (!force && c.t < LATTICE_TILT_MIN) break;
    if (picked.every((p) => Math.abs(p.theta - c.theta) >= TILT_APART)) picked.push(c);
    if (picked.length >= TILT_COARSE) break;
  }

  const lg = (yy: number, xx: number) => Math.log(pw[((yy + N) % N) * N + ((xx + N) % N)] + 1e-30);
  const sample = (fx: number, fy: number): number => {
    const xa = Math.round(fx);
    const ya = Math.round(fy);
    const dx = fx - xa;
    const dy = fy - ya;
    const wa = (dx * (dx - 1)) / 2;
    const wb = 1 - dx * dx;
    const wc = (dx * (dx + 1)) / 2;
    const row = (yy: number) => wa * lg(yy, xa - 1) + wb * lg(yy, xa) + wc * lg(yy, xa + 1);
    return Math.exp(
      ((dy * (dy - 1)) / 2) * row(ya - 1) +
        (1 - dy * dy) * row(ya) +
        ((dy * (dy + 1)) / 2) * row(ya + 1),
    );
  };

  const harmonics = (
    c: number,
    s: number,
    span: number,
    sc: number,
  ): { k: number; m: number }[] => {
    line(c, s, span);
    const out: { k: number; m: number }[] = [];
    for (const j of TILT_HARMONICS) {
      const f = j / (16 * sc);
      if (f < TILT_F_MAX) out.push({ k: f * N, m: med[Math.round(f * N)] });
    }
    return out;
  };
  const F = TILT_FINE;
  const along = (hs: { k: number; m: number }[], c: number, s: number): number => {
    let top = 0;
    for (let ds = -F.scale; ds <= F.scale + 1e-9; ds += F.scaleStep) {
      let sum = 0;
      for (const { k, m } of hs)
        sum += Math.sqrt(sample((k * c) / (1 + ds), (k * s) / (1 + ds)) / m);
      if (sum > top) top = sum;
    }
    return top;
  };
  const nft = Math.round(F.theta / F.thetaStep);
  const out: LatticeTilt[] = [];
  for (const best of picked) {
    const c0 = Math.cos(best.theta);
    const s0 = Math.sin(best.theta);
    const hx = harmonics(c0, s0, spanX, TILT_SCALES[best.ix]);
    const hy = harmonics(-s0, c0, spanY, TILT_SCALES[best.iy]);

    let center = best.theta;
    let fine = { j: -1, theta: center };
    for (let climb = 0; climb < TILT_CLIMB; climb++) {
      for (let it = -nft; it <= nft; it++) {
        const th = center + it * F.thetaStep;
        const c = Math.cos(th);
        const s = Math.sin(th);
        const j = along(hx, c, s) + along(hy, -s, c);
        if (j > fine.j) fine = { j, theta: th };
      }
      if (Math.abs(fine.theta - center) < (nft - 0.5) * F.thetaStep) break;
      center = fine.theta;
    }
    if (
      Math.abs(fine.theta) < from - F.theta ||
      Math.abs(fine.theta) < LATTICE_TILT_MIN_ANGLE ||
      Math.abs(fine.theta) > max + F.theta
    )
      continue;

    let axis = 0;
    for (let it = -nft; it <= nft; it++) {
      const th = it * F.thetaStep;
      const c = Math.cos(th);
      const s = Math.sin(th);
      axis = Math.max(axis, along(hx, c, s) + along(hy, -s, c));
    }
    if (axis >= fine.j) continue;

    if (out.every((o) => Math.abs(o.theta - fine.theta) > 5 * F.thetaStep))
      out.push({
        theta: fine.theta,
        t: best.t,
        ok: best.t >= LATTICE_TILT_MIN,
        rawTheta: best.theta,
      });
    if (out.length >= TILT_CANDIDATES) break;
  }
  return out;
}

export function latticeNotable(m: LatticeMatch): boolean {
  return m.components >= 110 && m.corr >= 0.55;
}

export interface ResizedMatch {
  sigma: number;

  searched: boolean;

  z?: number;
  sx: number;
  sy: number;
}

function matchResized(
  r: Residual,
  trace?: Trace,
): { resized?: ResizedMatch; lattice?: LatticeMatch; hint?: Hint } {
  const cands = latticeCandidates(r.res, r.w, r.h);
  if (cands.length === 0) return {};
  const center = (p: Float64Array) => {
    const m = p.reduce((s, v) => s + v, 0) / p.length;
    return p.map((v) => v - m);
  };
  const cxp = center(r.profile('x'));
  const cyp = center(r.profile('y'));
  let fix: { s: number; g: Geometry } | undefined;
  let pick: { s: number; g: Geometry; test: PhaseTest } | undefined;
  for (const c of cands) {
    const refined: Geometry = {
      sx: refineScale(cxp, c.sx),
      sy: refineScale(cyp, c.sy),
      ox: 0,
      oy: 0,
    };

    const snapped: Geometry = {
      sx: r.fullW / (P * Math.round(r.fullW / (P * c.sx))),
      sy: r.fullH / (P * Math.round(r.fullH / (P * c.sy))),
      ox: 0,
      oy: 0,
    };
    for (const g of [refined, snapped]) {
      const input = r.phaseInput(g, ALL_CH);
      const ta = new PhaseTest(input, ALL_CH);
      const f = Math.max(new PhaseTest(input, Y_ONLY).fixed(), ta.fixed());
      if (!fix || f > fix.s) fix = { s: f, g };

      if (g === refined) {
        const s = ta.search();
        if (!pick || s > pick.s) pick = { s, g, test: ta };
      }
    }
  }
  if (!fix || !pick) return { lattice: cands[0] };
  if (trace)
    Object.assign(trace, {
      'rs.fix': fix.s,
      'rs.fsx': fix.g.sx,
      'rs.s': pick.s,
      'rs.z': pick.test.searchWithDecoys().z,
      'rs.sx': pick.g.sx,
      'rs.sy': pick.g.sy,
      'rs.lat': cands[0].corr,
    });
  if (fix.s >= RESIZE_FIXED_MIN)
    return {
      resized: { sigma: fix.s, searched: false, sx: fix.g.sx, sy: fix.g.sy },
      lattice: cands[0],
    };
  if (pick.s >= RESIZE_SEARCH_MIN) {
    const z = pick.test.searchWithDecoys().z;
    if (z >= DECOY_MIN)
      return {
        resized: { sigma: pick.s, searched: true, z, sx: pick.g.sx, sy: pick.g.sy },
        lattice: cands[0],
      };
  }
  const hints: Hint[] = [];
  if (fix.s >= RESIZE_FIXED_HINT)
    hints.push({ sigma: fix.s, p: upperTail(fix.s) * RESIZE_TRIALS, kind: 'resized' });
  if (pick.s >= RESIZE_SEARCH_HINT)
    hints.push({ sigma: pick.s, p: searchTail(pick.s) * RESIZE_SEARCHES, kind: 'resized' });
  hints.sort((x, y) => x.p - y.p);
  return { lattice: cands[0], hint: hints[0] };
}

export interface OpenAiTileResult {
  whole?: Match;

  resized?: ResizedMatch;

  lattice?: LatticeMatch;

  hint?: Hint;

  map: LocalMap;
  hits: number;

  partial: boolean;

  orient?: number;
}

const ORIENT_MARGIN = 0.4;

export function openaiTile(px: Pixels, trace?: Trace): OpenAiTileResult | undefined {
  if (px.width < 384 || px.height < 384) return undefined;
  const r = new Residual(px);

  const upright = openaiTileUpright(px, r, trace);
  if (upright.whole || upright.partial) return upright;
  let hint = upright.hint;
  const offer = (h?: Hint) => {
    if (h && (!hint || h.p < hint.p)) hint = h;
  };

  let clock = Date.now();
  if (r.whole) {
    for (const o of ORIENTATIONS) {
      const ro = new Residual({ r, o });
      const nat = matchNatural(ro, trace, `o${o}nat`, ORIENT_MARGIN);
      const found = nat.match ? nat : matchCropped(ro, trace, `o${o}crop`, ORIENT_MARGIN);
      if (found.match) {
        const turned = orientPixels(px, o);
        const again = openaiTileUpright(turned, new Residual(turned));
        if (again.whole && !again.partial) return { ...again, orient: o };
      }

      offer(
        found.hint && { ...found.hint, p: Math.min(1, found.hint.p * (ORIENTATIONS.length + 1)) },
      );
    }
  }
  if (trace) trace['ms.orient'] = Date.now() - clock;
  clock = Date.now();

  const m = matchResized(r, trace);
  offer(m.hint);
  if (trace) trace['ms.resized'] = Date.now() - clock;
  return { ...upright, resized: m.resized, lattice: m.lattice, hint: m.resized ? undefined : hint };
}

function openaiTileUpright(px: Pixels, r: Residual, trace?: Trace): OpenAiTileResult {
  const { w, h } = r;
  const cols = Math.floor(w / BLOCK);
  const rows = Math.floor(h / BLOCK);
  const flags: boolean[] = new Array(cols * rows).fill(false);
  const map: LocalMap = { label: 'OpenAI の生成パターン', block: BLOCK, cols, rows, flags };
  const block = (i: number): Region => [
    (i % cols) * BLOCK,
    Math.floor(i / cols) * BLOCK,
    ((i % cols) + 1) * BLOCK,
    (Math.floor(i / cols) + 1) * BLOCK,
  ];
  let hint: Hint | undefined;
  const offer = (x?: Hint) => {
    if (x && (!hint || x.p < hint.p)) hint = x;
  };
  let clock = Date.now();
  const lap = (stage: string) => {
    if (trace) trace[`ms.${stage}`] = Date.now() - clock;
    clock = Date.now();
  };

  const first = matchNatural(r, trace);
  let whole = first.match;
  offer(first.hint);
  lap('natural');

  const reduced: { k: number; r: Residual }[] = [];
  if (!whole) {
    for (const k of [2, 3, 4]) {
      if (px.width % k || px.height % k || px.width / k < 384 || px.height / k < 384) continue;
      const rr = new Residual(boxReduce(px, k));
      reduced.push({ k, r: rr });
      const m = matchNatural(rr, trace, `up${k}`);
      offer(m.hint);
      if (m.match) {
        whole = { ...m.match, upscale: k };
        break;
      }
    }
  }

  lap('reduced');

  if (!whole) {
    const m = matchCropped(r, trace);
    whole = m.match;
    offer(m.hint);
  }
  if (!whole) {
    for (const { k, r: rr } of reduced) {
      const m = matchCropped(rr, trace, `up${k}crop`);
      offer(m.hint);
      if (m.match) {
        whole = { ...m.match, upscale: k };
        break;
      }
    }
  }

  lap('cropped');

  let partial = false;
  if (whole && whole.rule === 'tile' && !whole.upscale) {
    let empty = 0;
    for (let i = 0; i < flags.length; i++) {
      const t = r.tile(whole, block(i));
      const raw = corrShifted(t, TEMPLATE, whole.dy, whole.dx);
      flags[i] = raw >= 0.4 && corrShifted(removePeriod2(t), TEMPLATE2, whole.dy, whole.dx) >= 0.22;
      if (raw < 0.1) empty++;
    }
    partial = flags.length >= 6 && empty >= Math.max(3, flags.length * 0.2);

    if (partial)
      for (let i = 0; i < flags.length; i++)
        flags[i] = corrShifted(r.tile(whole, block(i)), TEMPLATE, whole.dy, whole.dx) >= 0.1;
  } else if (!whole) {
    const ex = estimateScale(r.profile('x'));
    const ey = estimateScale(r.profile('y'));
    const est: Geometry = { sx: ex ?? r.natural.sx, sy: ey ?? r.natural.sy, ox: 0, oy: 0 };
    const groups = new Map<number, number[]>();
    for (let i = 0; i < flags.length; i++) {
      const s = bestShift(r.tile(est, block(i)), 0.5);
      if (s && s.corr2 >= 0.4) {
        const key = s.dy * P + s.dx;
        groups.set(key, [...(groups.get(key) ?? []), i]);
      }
    }
    for (const list of groups.values()) {
      if (list.length < 3) continue;

      const ps = phaseSearch(r, est, list.map(block));
      if (trace) trace['blocks.s'] = Math.max(trace['blocks.s'] ?? -9, ps.s);
      if (ps.s >= CROP_TILE_MIN) for (const i of list) flags[i] = true;
    }
    partial = flags.some(Boolean);
  }
  const hits = flags.filter(Boolean).length;
  lap('blocks');

  return { whole, hint: whole || partial ? undefined : hint, map, hits, partial };
}

const sig = (v: number) => `${v.toFixed(1)}σ`;

export function openaiTileEvidence(
  px: Pixels,
  lossy = false,
): { evidence: Evidence[]; map?: LocalMap } {
  return openaiEvidenceFrom(openaiTile(px), lossy);
}

export function openaiEvidenceFrom(
  r: OpenAiTileResult | undefined,
  lossy = false,
): { evidence: Evidence[]; map?: LocalMap } {
  if (!r) return { evidence: [] };
  const total = r.map.flags.length;
  const cover = total ? r.hits / total : 0;
  const provider = 'OpenAI (ChatGPT / gpt-image / DALL·E)';
  const tail = 'SynthID のペイロードを読んだわけではなく、生成パイプラインの指紋です。';

  if (r.whole) {
    const m = r.whole;
    const up = m.upscale
      ? `この画像は ${m.upscale} 倍に拡大 (高画質化) されたものとして、${m.upscale}×${m.upscale} 画素の平均で元の解像度に戻して照合しています。`
      : '';

    if (!(r.partial && !lossy)) {
      const turn = r.orient ? orientationLabel(r.orient) : '';
      const tags = [
        turn,
        m.cropped ? '切り抜きあり' : '',
        m.upscale ? `${m.upscale} 倍に拡大` : '',
        m.rule === 'tile' ? '' : '加工で弱まった状態',
      ].filter(Boolean);

      const p = Math.min(
        1,
        (m.cropped ? searchTail(m.sigma) * CROP_SEARCHES : upperTail(m.sigma) * NATURAL_TRIALS) *
          (r.orient ? ORIENTATIONS.length + 1 : 1),
      );
      const supported = m.rule !== 'phase';
      const phaseNote =
        `位相一致検定は ${sig(m.sigma)}${m.cropped ? ' (位置ずれを探索した値)' : ''}。パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(p)} です` +
        (supported ? ' (これに加えてタイル相関の基準も満たしています)。' : '。');
      const how =
        m.rule === 'tile'
          ? `ChatGPT / gpt-image 系の出力に共通する 16×16 の微小パターンと、この画像の高域残差が一致しました (タイル相関 ${m.corr2.toFixed(2)}。OpenAI の実画像は 0.75〜0.95、対照は位置ずれ探索後でも最大 0.45)。`
          : m.rule === 'antisymmetric'
            ? `再圧縮などでパターンが弱まっていますが、JPEG のブロックノイズの影響を受けない非対称成分だけで照合すると、ChatGPT / gpt-image 系の固定パターンと一致しました (相関 ${m.corr.toFixed(2)} / ${m.corr2.toFixed(2)}、基準は 0.30 と 0.22 の両方)。`
            : `加工 (ぼかし・高画質化・ベクター変換など) でパターンが弱まっていますが、成分ごとの位相が ChatGPT / gpt-image 系の固定パターンと有意に揃っています。`;
      const coverage =
        m.rule === 'tile' && !m.upscale && !lossy && total > 0
          ? `ブロック単位でも基準を満たした範囲は画像の ${(cover * 100).toFixed(0)}% (${r.hits}/${total} ブロック) で、残りの領域にも弱いながら同じパターンが確認できます。`
          : '';

      const lift = m.cropped ? 1 : 0;
      const strength: Evidence['strength'] =
        m.rule === 'tile' &&
        m.corr2 >= 0.7 &&
        cover >= 0.8 &&
        !m.upscale &&
        m.sigma >= DEFINITIVE_MIN
          ? 'definitive'
          : m.sigma >= 5 + lift ||
              (m.rule === 'tile' && m.corr2 >= 0.5 && m.sigma >= 4.2 + lift) ||
              (m.rule === 'antisymmetric' && m.corr >= 0.5 && m.corr2 >= 0.35 && m.sigma >= 4.2)
            ? 'strong'
            : 'moderate';
      return {
        map: undefined,
        evidence: [
          {
            id: 'gridprint-openai',
            category: 'watermark',
            title: `OpenAI 画像生成の固定パターンと一致 (位相一致 ${sig(m.sigma)}${tags.length ? '・' + tags.join('・') : ''})`,
            detail:
              (turn ? `この画像は${turn}されたものとして、向きを戻して照合しています。` : '') +
              up +
              how +
              phaseNote +
              coverage +
              'メタデータを削除しても残ります。' +
              tail,
            strength,
            direction: 'ai',
            provider,
            raw: `判定基準: ${m.rule}, 引き伸ばし率 横 ${m.sx.toFixed(5)} / 縦 ${m.sy.toFixed(5)}, シフト (${m.dx}, ${m.dy}), タイル相関 ${m.corr.toFixed(2)} / ${m.corr2.toFixed(2)}`,
          },
        ],
      };
    }
  }
  if (r.partial && r.hits >= 3) {
    return {
      map: r.map,
      evidence: [
        {
          id: 'gridprint-openai-partial',
          category: 'watermark',
          title: `画像の一部に OpenAI 画像生成の固定パターン (${r.hits}/${total} ブロック, 約 ${(cover * 100).toFixed(0)}%)`,
          detail:
            'ChatGPT / gpt-image 系の固定パターンが、画像の一部の領域だけで見つかりました (プレビュー上の枠が該当領域。残りの領域にはパターンがまったくありません)。' +
            '考えられるのは、(1) AI 生成画像の一部を別の画像に貼り込んだ合成、(2) AI 生成画像の一部を別の素材で上書きした加筆、(3) AI 生成画像を高画質化・ノイズ除去した結果、平坦な領域でパターンが消えたもの、のいずれかです。' +
            'どの場合も、枠の領域は OpenAI の生成画像に由来します。該当領域だけを集めた位相一致検定も通っています。' +
            (lossy
              ? '再圧縮された画像なので、全体に弱まったパターンが一部だけ残っている可能性もあります。'
              : ''),
          strength: r.hits >= 6 && !lossy ? 'strong' : 'moderate',
          direction: 'ai-edit',
          provider,
        },
      ],
    };
  }
  if (r.resized) {
    const m = r.resized;
    const p = m.searched
      ? searchTail(m.sigma) * RESIZE_SEARCHES
      : upperTail(m.sigma) * RESIZE_TRIALS;
    return {
      evidence: [
        {
          id: 'gridprint-openai',
          category: 'watermark',
          title: `OpenAI 画像生成の固定パターンと一致 (位相一致 ${sig(m.sigma)}・${m.sx.toFixed(2)} 倍にリサイズ${m.searched ? '・切り抜きあり' : ''})`,
          detail:
            `この画像は元の約 ${m.sx.toFixed(2)} 倍にリサイズ${m.searched ? ' (スクリーンショットなど、切り抜きを伴うもの)' : ''}されていますが、倍率を推定して内部グリッドに戻すと、成分ごとの位相が ChatGPT / gpt-image 系の固定パターンと揃いました。` +
            `位相一致検定は ${sig(m.sigma)} (${m.searched ? '倍率と位置ずれを探索した値' : '倍率の候補を探索した値。位置は画像の左上に固定'})。パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(p)} です` +
            (m.z !== undefined
              ? ` (位相だけ乱数にした偽テンプレート 16 個との比較でも z = ${m.z.toFixed(1)})。`
              : '。') +
            tail,
          strength: m.sigma >= (m.searched ? RESIZE_SEARCH_MIN + 1 : 5.5) ? 'strong' : 'moderate',
          direction: 'ai',
          provider,
          raw: `倍率 横 ${m.sx.toFixed(5)} / 縦 ${m.sy.toFixed(5)}`,
        },
      ],
    };
  }
  const evidence: Evidence[] = [];
  if (r.hint) {
    const h = r.hint;
    const what =
      h.kind === 'natural'
        ? '無加工を仮定した照合'
        : h.kind === 'cropped'
          ? '切り抜きを仮定した照合 (位置ずれを探索)'
          : 'リサイズを仮定した照合 (倍率を探索)';
    evidence.push({
      id: 'gridprint-openai-hint',
      category: 'statistical',
      title: `OpenAI 画像生成の固定パターンに弱い一致 (位相一致 ${sig(h.sigma)}・判定基準には届かず)`,
      detail:
        `${what}で、成分ごとの位相が ChatGPT / gpt-image 系の固定パターンにやや揃っています。パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(h.p)} で、` +
        '誤って疑いをかけないための判定基準 (偶然の確率が数万分の 1 以下) には届きません。OpenAI の生成画像が高画質化・縮小・再圧縮などで強く加工された場合にこの程度の値になりますが、これだけでは AI 生成とは言えません。',
      strength: 'weak',
      direction: 'ai',
    });
  }
  if (r.lattice && latticeNotable(r.lattice)) {
    const m = r.lattice;
    evidence.push({
      id: 'lattice-upsampler',
      category: 'statistical',
      title: `学習型アップサンプラに特有の格子状ノイズ (${m.sx.toFixed(2)} 倍相当, 一致度 ${m.corr.toFixed(2)})`,
      detail:
        '周期 4〜8 画素の格子点にエネルギーが集中しています。生成 AI の出力や AI による高画質化 (アップスケーラ) が残す周期ノイズの配置と一致しますが、OpenAI の固定パターンとは位相が揃っておらず、どのツールによるものかは特定できません。AI で高画質化した実写でも現れるため、AI 生成の根拠としては扱いません。',
      strength: 'info',
      direction: 'neutral',
    });
  }
  return { evidence };
}
