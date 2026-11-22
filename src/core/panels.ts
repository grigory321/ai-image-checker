import type { Pixels } from './types';

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

const STEP = 10;
const SEAM_MIN = 0.4;
const SEAM_STRONG = 0.7;
const SEAM_RISE = 0.3;

const MAX_SEAMS = 8;
const MIN_FRACTION = 0.18;
const MIN_SIDE = 320;
const MAX_REGIONS = 10;

const MAX_CELLS = 6;

const SIDE_MIN = 0.7;

const SIDE_SPARE = 0.45;

const MAX_CELLS_FRAMED = 3;
const FRAMED_QUALITY = 0.4;

const BAND_QUALITY = 0.3;

const AREA_BONUS = 0.1;

const NEAR = 12;
const NEAR_KEEP = 3;

const EDGE = 0.01;

const MAX_DEPTH = 3;
const MAX_PASSES = 200;

interface Tuning {
  seamMin: number;
  seamRise: number;
  minFraction: number;
  maxRegions: number;
}
const STANDARD: Tuning = {
  seamMin: SEAM_MIN,
  seamRise: SEAM_RISE,
  minFraction: MIN_FRACTION,
  maxRegions: MAX_REGIONS,
};
const RELAXED: Tuning = { seamMin: 0.2, seamRise: 0.15, minFraction: 0.12, maxRegions: 12 };

function seams(score: Float64Array, n: number, t: Tuning): { at: number; v: number }[] {
  const found: { at: number; v: number }[] = [];
  const before: number[] = [];
  const after: number[] = [];
  const median = (a: number[]) => {
    a.sort((p, q) => p - q);
    return a[a.length >> 1] ?? 0;
  };
  const lo = Math.max(4, Math.floor(n * EDGE));
  for (let i = lo; i < n - lo - 1; i++) {
    const v = score[i];
    if (v < t.seamMin) continue;
    let isMax = true;
    for (let d = -2; d <= 2; d++) if (d !== 0 && score[i + d] > v) isMax = false;
    if (!isMax) continue;
    before.length = 0;
    after.length = 0;
    for (let d = 3; d <= 24; d++) {
      if (i - d >= 0) before.push(score[i - d]);
      if (i + d < n) after.push(score[i + d]);
    }
    const low = Math.min(median(before), median(after));
    if (v - low >= t.seamRise && v >= low * 3) found.push({ at: i + 1, v });
  }
  return found.sort((a, b) => b.v - a.v).slice(0, MAX_SEAMS);
}

const cache = new WeakMap<Pixels, Region[]>();
const relaxedCache = new WeakMap<Pixels, Region[]>();

export function findRegions(px: Pixels, relaxed = false): Region[] {
  const store = relaxed ? relaxedCache : cache;
  let regions = store.get(px);
  if (!regions) {
    regions = computeRegions(px, relaxed ? RELAXED : STANDARD);
    if (relaxed) {
      const known = findRegions(px);
      regions = regions.filter(
        (r) => !known.some((k) => k.x === r.x && k.y === r.y && k.w === r.w && k.h === r.h),
      );
    }
    store.set(px, regions);
  }
  return regions;
}

interface Edges {
  W: number;
  H: number;
  pv: Uint16Array | Uint32Array;
  ph: Uint16Array | Uint32Array;
}

function buildEdges(px: Pixels): Edges {
  const { width: W, height: H, data } = px;
  const Counts = Math.max(W, H) < 65535 ? Uint16Array : Uint32Array;
  const pv = new Counts((H + 1) * W);
  const ph = new Counts(H * (W + 1));
  let cur = new Float32Array(W);
  let next = new Float32Array(W);
  const lumaRow = (y: number, out: Float32Array) => {
    let i = y * W * 4;
    for (let x = 0; x < W; x++, i += 4)
      out[x] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  lumaRow(0, cur);
  for (let y = 0; y < H; y++) {
    const last = y + 1 >= H;
    if (!last) lumaRow(y + 1, next);
    const o = y * W;
    const p = y * (W + 1);
    let run = 0;
    for (let x = 0; x < W; x++) {
      const v = cur[x];
      pv[o + W + x] = pv[o + x] + (x + 1 < W && Math.abs(cur[x + 1] - v) >= STEP ? 1 : 0);
      ph[p + x] = run;
      if (!last && Math.abs(next[x] - v) >= STEP) run++;
    }
    ph[p + W] = run;
    const t = cur;
    cur = next;
    next = t;
  }
  return { W, H, pv, ph };
}

interface Candidate extends Region {
  support: number;

  quality: number;

  cell: boolean;

  depth: number;
}

function cut(e: Edges, r: Region, framedOk: boolean, t: Tuning): Omit<Candidate, 'depth'>[] {
  const { W, pv, ph } = e;
  const col = new Float64Array(r.w);
  const row = new Float64Array(r.h);
  const top = r.y * W + r.x;
  const bottom = (r.y + r.h) * W + r.x;
  for (let x = 0; x + 1 < r.w; x++) col[x] = (pv[bottom + x] - pv[top + x]) / r.h;
  for (let y = 0; y + 1 < r.h; y++) {
    const o = (r.y + y) * (W + 1) + r.x;
    row[y] = (ph[o + r.w] - ph[o]) / r.w;
  }
  const xs = seams(col, r.w, t);
  const ys = seams(row, r.h, t);
  const framed = framedOk && xs.length >= 2 && ys.length >= 2;
  if (!framed && ![...xs, ...ys].some((k) => k.v >= SEAM_STRONG)) return [];
  const cuts = (list: { at: number; v: number }[], min: number) =>
    list
      .filter((k) => k.v >= min)
      .map((k) => k.at)
      .sort((a, b) => a - b);
  const out = new Map<string, Omit<Candidate, 'depth'>>();
  const add = (xi: Span[], yi: Span[]) => {
    for (const sx of xi) {
      for (const sy of yi) {
        if (sx.len === r.w && sy.len === r.h) continue;
        const q = { x: r.x + sx.from, y: r.y + sy.from, w: sx.len, h: sy.len };
        const key = `${q.x},${q.y},${q.w},${q.h}`;
        if (out.has(key)) continue;
        const { support, quality } = edgeQuality(e, q);
        const cell = !sx.merged && !sy.merged;

        if (!cell && support < SIDE_SPARE) continue;
        out.set(key, { ...q, support, quality, cell });
      }
    }
  };

  add(spans(cuts(xs, SEAM_STRONG), r.w, t), spans(cuts(ys, SEAM_STRONG), r.h, t));
  add(spans(cuts(xs, t.seamMin), r.w, t), spans(cuts(ys, t.seamMin), r.h, t));
  return [...out.values()];
}

interface Span {
  from: number;
  len: number;

  merged: boolean;
}

function spans(cutsAt: number[], n: number, t: Tuning): Span[] {
  const edges = [0, ...cutsAt, n];
  const list: Span[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const len = edges[j] - edges[i];
      if (len >= MIN_SIDE && len >= n * t.minFraction)
        list.push({ from: edges[i], len, merged: j > i + 1 });
    }
  }
  return list;
}

function edgeQuality(e: Edges, q: Region): { support: number; quality: number } {
  const { W, H, pv, ph } = e;
  const reach = (len: number) => Math.max(8, Math.min(32, Math.round(len * 0.05)));

  const vertical = (col: number, ya: number, yb: number) => {
    const a = Math.max(0, ya);
    const b = Math.min(H, yb);
    return b - a < 4 ? 0 : (pv[b * W + col] - pv[a * W + col]) / (b - a);
  };
  const horizontal = (row: number, xa: number, xb: number) => {
    const a = Math.max(0, xa);
    const b = Math.min(W, xb);
    return b - a < 4 ? 0 : (ph[row * (W + 1) + b] - ph[row * (W + 1) + a]) / (b - a);
  };
  const lv = reach(q.h);
  const lh = reach(q.w);
  let support = 1;
  let quality = 1;
  const column = (col: number) => {
    const along = vertical(col, q.y, q.y + q.h);
    support = Math.min(support, along);
    quality = Math.min(
      quality,
      along - Math.max(vertical(col, q.y - lv, q.y), vertical(col, q.y + q.h, q.y + q.h + lv)),
    );
  };
  const line = (row: number) => {
    const along = horizontal(row, q.x, q.x + q.w);
    support = Math.min(support, along);
    quality = Math.min(
      quality,
      along - Math.max(horizontal(row, q.x - lh, q.x), horizontal(row, q.x + q.w, q.x + q.w + lh)),
    );
  };
  if (q.x > 0) column(q.x - 1);
  if (q.x + q.w < W) column(q.x + q.w - 1);
  if (q.y > 0) line(q.y - 1);
  if (q.y + q.h < H) line(q.y + q.h - 1);
  return { support, quality: Math.max(0, quality) };
}

const spare = (r: Candidate) => !r.cell && r.support < SIDE_MIN;

function computeRegions(px: Pixels, t: Tuning): Region[] {
  const { width: w, height: h } = px;
  if (w < MIN_SIDE * 1.2 && h < MIN_SIDE * 1.2) return [];
  const e = buildEdges(px);
  const all = new Map<string, Candidate>();

  const queue: Candidate[] = [{ x: 0, y: 0, w, h, support: 1, quality: 0, cell: true, depth: 0 }];
  for (let pass = 0; pass < MAX_PASSES && queue.length > 0; pass++) {
    let at = 0;
    for (let i = 1; i < queue.length; i++)
      if (queue[i].w * queue[i].h > queue[at].w * queue[at].h) at = i;
    const r = queue.splice(at, 1)[0];
    for (const q of cut(e, r, r.depth === 0, t)) {
      const key = `${q.x},${q.y},${q.w},${q.h}`;
      if (all.has(key)) continue;
      const c = { ...q, depth: r.depth + 1 };
      all.set(key, c);

      if (c.depth < MAX_DEPTH && !spare(c)) queue.push(c);
    }
  }
  return selectRegions([...all.values()], w, h, t);
}

function selectRegions(list: Candidate[], w: number, h: number, t: Tuning): Region[] {
  const area = (r: Region) => r.w * r.h;
  const sides = (r: Region) =>
    Number(r.x > 0) + Number(r.y > 0) + Number(r.x + r.w < w) + Number(r.y + r.h < h);
  const score = (r: Candidate) =>
    (sides(r) >= 3 ? r.quality : Math.min(r.quality, BAND_QUALITY)) +
    (AREA_BONUS * area(r)) / (w * h);
  const byEdge = (a: Candidate, b: Candidate) => score(b) - score(a) || area(b) - area(a);
  const framed = list.some((r) => sides(r) === 4 && r.quality >= FRAMED_QUALITY);
  const cells = list.filter((r) => r.cell && r.depth === 1).sort((a, b) => area(b) - area(a));
  const picked = cells.slice(0, framed ? MAX_CELLS_FRAMED : MAX_CELLS);

  const near = (a: Region, b: Region) =>
    Math.abs(a.x - b.x) <= NEAR &&
    Math.abs(a.y - b.y) <= NEAR &&
    Math.abs(a.x + a.w - b.x - b.w) <= NEAR &&
    Math.abs(a.y + a.h - b.y - b.h) <= NEAR;
  const groups: Candidate[][] = [];
  for (const r of list.filter((c) => !picked.includes(c)).sort(byEdge)) {
    if (picked.length >= t.maxRegions) break;
    const g = groups.find((members) => near(members[0], r));
    if (!g) groups.push([r]);
    else if (g.length < NEAR_KEEP) g.push(r);
    else continue;
    picked.push(r);
  }
  return picked.sort(byEdge).map(({ x, y, w: rw, h: rh }) => ({ x, y, w: rw, h: rh }));
}

export function cropRegion(px: Pixels, r: Region): Pixels {
  const data = new Uint8ClampedArray(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) {
    const from = ((r.y + y) * px.width + r.x) * 4;
    data.set(px.data.subarray(from, from + r.w * 4), y * r.w * 4);
  }
  return { width: r.w, height: r.h, data };
}

export function describeRegion(px: Pixels, r: Region): string {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return `左から ${pct(r.x / px.width)}〜${pct((r.x + r.w) / px.width)}・上から ${pct(r.y / px.height)}〜${pct((r.y + r.h) / px.height)} の範囲 (${r.w}×${r.h} 画素)`;
}
