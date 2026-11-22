import { OAI_PHASE } from './oaiphasedata';

export type PhaseTable = readonly (readonly [number, number, number, number, number])[];

export interface PhaseInput {
  tiles: (Float64Array | undefined)[];

  sigma: number[];

  sx: number;
  sy: number;
}

const P = 16;
const CLIP = 5;

interface Term {
  a: number;
  b: number;

  m: number;

  arg: number;

  phase: number;

  self: boolean;

  group: number;
}

function coefficient(t: Float64Array, a: number, b: number): [number, number] {
  let re = 0;
  let im = 0;
  for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
      const k = (((a * y + b * x) % P) + P) % P;
      re += t[y * P + x] * COS16[k];
      im -= t[y * P + x] * SIN16[k];
    }
  }
  return [re / 256, im / 256];
}

const COS16 = Float64Array.from({ length: P }, (_, i) => Math.cos((2 * Math.PI * i) / P));
const SIN16 = Float64Array.from({ length: P }, (_, i) => Math.sin((2 * Math.PI * i) / P));

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class PhaseTest {
  private readonly terms: Term[] = [];
  private readonly groups: boolean[] = [];
  private readonly norm: number;

  constructor(input: PhaseInput, channels: readonly number[], table: PhaseTable = OAI_PHASE) {
    const index = new Map<number, number>();
    for (const [ch, a, b, phase, rho] of table) {
      const t = input.tiles[ch];
      if (!t || !channels.includes(ch)) continue;

      if (Math.abs(a) / (P * input.sy) > 0.5 || Math.abs(b) / (P * input.sx) > 0.5) continue;
      const [re, im] = coefficient(t, a, b);
      const z = Math.hypot(re, im) / (input.sigma[ch] + 1e-30);
      const m = Math.min(z, CLIP) * rho;
      const self = (a === 0 || a === -8) && (b === 0 || b === -8);
      const key = (a + 8) * P + (b + 8);
      let group = index.get(key);
      if (group === undefined) {
        group = this.groups.length;
        index.set(key, group);
        this.groups.push(self);
      }
      this.terms.push({ a, b, m, arg: Math.atan2(im, re), phase, self, group });
    }
    this.norm = this.normFor();
  }

  private normFor(phases?: Float64Array): number {
    const re = new Float64Array(this.groups.length);
    const im = new Float64Array(this.groups.length);
    this.terms.forEach((t, i) => {
      const d = t.arg - (phases ? phases[i] : t.phase);
      re[t.group] += t.m * Math.cos(d);
      im[t.group] += t.m * Math.sin(d);
    });
    let v = 0;
    for (let g = 0; g < re.length; g++)
      v += this.groups[g] ? re[g] * re[g] : (re[g] * re[g] + im[g] * im[g]) / 2;
    return Math.sqrt(v + 1e-30);
  }

  get count(): number {
    return this.terms.length;
  }

  fixed(): number {
    let s = 0;
    for (const t of this.terms) s += t.m * Math.cos(t.arg - t.phase);
    return s / this.norm;
  }

  search(fine = 4, phases?: Float64Array): number {
    if (this.terms.length === 0) return 0;
    const n = P * fine;
    const cos = TABLES.get(n) ?? makeTable(n);
    const mc = new Float64Array(this.terms.length);
    const ms = new Float64Array(this.terms.length);
    this.terms.forEach((t, i) => {
      const d = t.arg - (phases ? phases[i] : t.phase);
      mc[i] = t.m * Math.cos(d);
      ms[i] = t.self ? 0 : t.m * Math.sin(d);
    });
    let best = -Infinity;
    for (let u = 0; u < n; u++) {
      for (let v = 0; v < n; v++) {
        let s = 0;
        for (let i = 0; i < this.terms.length; i++) {
          const k = (((this.terms[i].a * u + this.terms[i].b * v) % n) + n) % n;
          s += mc[i] * cos.c[k] - ms[i] * cos.s[k];
        }
        if (s > best) best = s;
      }
    }
    return best / (phases ? this.normFor(phases) : this.norm);
  }

  searchWithDecoys(decoys = 16, fine = 4): { s: number; z: number } {
    const s = this.search(fine);
    const rand = mulberry32(0x5eed + this.terms.length);
    const vals: number[] = [];
    for (let d = 0; d < decoys; d++) {
      const ph = Float64Array.from(this.terms, (t) =>
        t.self ? (rand() < 0.5 ? 0 : Math.PI) : rand() * 2 * Math.PI,
      );
      vals.push(this.search(fine, ph));
    }
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    return { s, z: (s - mean) / (sd + 1e-9) };
  }
}

const TABLES = new Map<number, { c: Float64Array; s: Float64Array }>();
function makeTable(n: number): { c: Float64Array; s: Float64Array } {
  const t = {
    c: Float64Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * i) / n)),
    s: Float64Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * i) / n)),
  };
  TABLES.set(n, t);
  return t;
}

export function upperTail(z: number): number {
  if (z < 0) return 1 - upperTail(-z);
  if (z >= 3) {
    const q = 1 / (z * z);
    return (
      (Math.exp(-0.5 * z * z) / (z * Math.sqrt(2 * Math.PI))) * (1 - q + 3 * q * q - 15 * q * q * q)
    );
  }

  const t = 1 / (1 + 0.2316419 * z);
  const poly =
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return (Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI)) * poly;
}

export function oneIn(p: number): string {
  const n = 1 / Math.min(1, Math.max(p, 1e-300));
  if (n < 10) return `${n.toFixed(1)} 分の 1`;
  if (n >= 1e12) return '1 兆分の 1 未満';
  const lead = (v: number) => {
    const d = 10 ** Math.floor(Math.log10(v));
    return Math.round(v / d) * d;
  };
  if (n >= 1e8) return `${lead(n / 1e8)} 億分の 1`;
  if (n >= 1e4) return `${lead(n / 1e4)} 万分の 1`;
  return `${lead(n)} 分の 1`;
}

export function chance(sigma: number, trials = 1): string {
  return oneIn(upperTail(sigma) * trials);
}

export function searchTail(s: number): number {
  return Math.min(1, 1.75 * s * s * upperTail(s));
}
