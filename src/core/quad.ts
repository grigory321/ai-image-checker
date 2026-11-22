import { gaussianBlur } from './lattice';
import type { Pixels } from './types';

export interface Quad {
  corners: [number, number][];

  support: number;

  mean: number;

  area: number;

  tilt: number;
}

const WORK = 384;
const FINE = 1600;
const THETA_BINS = 180;
const MAX_LINES = 28;

const PARALLEL_MAX = 30;
const CROSS_MIN = 50;

const SIDE_MIN = 0.2;
const SIDE_SECOND = 0.5;
const SIDE_MEAN = 0.75;
const AREA_MIN = 0.25;

const TILT_MIN = 1;

const FULL_FRAME = 0.03;

const FIT_MIN = 0.3;
const FIT_NEAR = 1.5;

function shrink(px: Pixels, k: number): { v: Float64Array; w: number; h: number } {
  const w = Math.floor(px.width / k);
  const h = Math.floor(px.height / k);
  const v = new Float64Array(w * h);
  const d = px.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let j = 0; j < k; j++) {
        let i = ((y * k + j) * px.width + x * k) * 4;
        for (let n = 0; n < k; n++, i += 4)
          sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      }
      v[y * w + x] = sum / (k * k);
    }
  }
  return { v, w, h };
}

interface Line {
  theta: number;
  rho: number;
  votes: number;
}

const cross2 = (a: Line, b: Line): [number, number] | undefined => {
  const ca = Math.cos(a.theta);
  const sa = Math.sin(a.theta);
  const cb = Math.cos(b.theta);
  const sb = Math.sin(b.theta);
  const det = ca * sb - sa * cb;
  if (Math.abs(det) < 1e-6) return undefined;
  return [(a.rho * sb - b.rho * sa) / det, (b.rho * ca - a.rho * cb) / det];
};

const angleBetween = (a: number, b: number): number => {
  const d = Math.abs(a - b) % Math.PI;
  return (Math.min(d, Math.PI - d) * 180) / Math.PI;
};

function order(pts: [number, number][]): [number, number][] {
  const cx = (pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) / 4;
  const cy = (pts[0][1] + pts[1][1] + pts[2][1] + pts[3][1]) / 4;
  const sorted = [...pts].sort(
    (p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx),
  );
  let first = 0;
  for (let i = 1; i < 4; i++)
    if (sorted[i][0] + sorted[i][1] < sorted[first][0] + sorted[first][1]) first = i;
  return [0, 1, 2, 3].map((i) => sorted[(first + i) % 4]);
}

function quadArea(q: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = q[i];
    const [x1, y1] = q[(i + 1) % 4];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

function convex(q: [number, number][]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i];
    const [bx, by] = q[(i + 1) % 4];
    const [cx, cy] = q[(i + 2) % 4];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(z) < 1e-9) return false;
    if (sign === 0) sign = Math.sign(z);
    else if (Math.sign(z) !== sign) return false;
  }
  return true;
}

export function findQuad(px: Pixels, trace?: Record<string, unknown>): Quad | undefined {
  const long = Math.max(px.width, px.height);
  if (Math.min(px.width, px.height) < 480) return undefined;
  const k = Math.max(1, Math.round(long / WORK));
  const small = shrink(px, k);
  const { w, h } = small;
  const v = gaussianBlur(small.v, w, h, 1.2);

  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const mag = new Float32Array(w * h);
  const mags: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = v[i - w - 1];
      const b = v[i - w];
      const c = v[i - w + 1];
      const d = v[i - 1];
      const f = v[i + 1];
      const g = v[i + w - 1];
      const hh = v[i + w];
      const j = v[i + w + 1];
      gx[i] = (c + 2 * f + j - a - 2 * d - g) / 8;
      gy[i] = (g + 2 * hh + j - a - 2 * b - c) / 8;
      mag[i] = Math.hypot(gx[i], gy[i]);
      if ((x + y * 7) % 5 === 0) mags.push(mag[i]);
    }
  }
  mags.sort((p, q) => p - q);

  const strong = Math.max(2, mags[Math.floor(mags.length * 0.88)] ?? 0);
  const weak = strong / 2;

  const D = Math.ceil(Math.hypot(w, h));
  const R = 2 * D + 1;
  const acc = new Float32Array(THETA_BINS * R);
  const cos = Float64Array.from({ length: THETA_BINS }, (_, t) =>
    Math.cos((t * Math.PI) / THETA_BINS),
  );
  const sin = Float64Array.from({ length: THETA_BINS }, (_, t) =>
    Math.sin((t * Math.PI) / THETA_BINS),
  );
  const edge = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (mag[i] < weak) continue;
      edge[i] = 1;
      const weight = Math.min(1, mag[i] / strong);
      let phi = Math.atan2(gy[i], gx[i]);
      if (phi < 0) phi += Math.PI;
      const t0 = Math.round((phi * THETA_BINS) / Math.PI);
      for (let dt = -2; dt <= 2; dt++) {
        const t = (((t0 + dt) % THETA_BINS) + THETA_BINS) % THETA_BINS;
        const rho = Math.round(x * cos[t] + y * sin[t]) + D;
        acc[t * R + rho] += weight;
      }
    }
  }

  const lines: Line[] = [];
  const minVotes = 0.07 * Math.min(w, h);
  const work = Float32Array.from(acc);
  for (let n = 0; n < MAX_LINES; n++) {
    let best = 0;
    let at = -1;
    for (let i = 0; i < work.length; i++) {
      if (work[i] > best) {
        best = work[i];
        at = i;
      }
    }
    if (at < 0 || best < minVotes) break;
    const t = Math.floor(at / R);
    const r = (at % R) - D;
    lines.push({ theta: (t * Math.PI) / THETA_BINS, rho: r, votes: best });
    for (let dt = -6; dt <= 6; dt++) {
      let tt = t + dt;
      let rr = r;
      if (tt < 0) {
        tt += THETA_BINS;
        rr = -r;
      } else if (tt >= THETA_BINS) {
        tt -= THETA_BINS;
        rr = -r;
      }
      for (let dr = -8; dr <= 8; dr++) {
        const q = rr + dr + D;
        if (q >= 0 && q < R) work[tt * R + q] = 0;
      }
    }
  }
  if (trace)
    Object.assign(trace, {
      k,
      w,
      h,
      strong,
      lines: lines.map((l) => [Math.round((l.theta * 180) / Math.PI), l.rho, Math.round(l.votes)]),
    });
  if (lines.length < 4) return undefined;

  const sideSupport = (p: [number, number], q: [number, number]): number => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const steps = Math.max(2, Math.round(len));
    const nx = -(q[1] - p[1]) / len;
    const ny = (q[0] - p[0]) / len;
    let hit = 0;
    let total = 0;
    for (let s = 0; s <= steps; s++) {
      const x = p[0] + ((q[0] - p[0]) * s) / steps;
      const y = p[1] + ((q[1] - p[1]) * s) / steps;
      total++;
      for (let o = -1.5; o <= 1.5; o += 0.75) {
        const xi = Math.round(x + nx * o);
        const yi = Math.round(y + ny * o);
        if (xi < 1 || yi < 1 || xi >= w - 1 || yi >= h - 1) continue;
        const i = yi * w + xi;
        if (!edge[i]) continue;

        const dot = Math.abs(gx[i] * nx + gy[i] * ny) / mag[i];
        if (dot >= 0.906) {
          hit++;
          break;
        }
      }
    }
    return hit / total;
  };
  let best:
    { q: [number, number][]; min: number; mean: number; area: number; score: number } | undefined;
  const n = lines.length;

  const meet: ([number, number] | undefined)[] = new Array(n * n);
  for (let a = 0; a < n; a++)
    for (let c = 0; c < n; c++) meet[a * n + c] = a === c ? undefined : cross2(lines[a], lines[c]);
  const supports = new Map<number, number>();
  const supportOf = (a: number, c: number, d: number): number => {
    const key = (a * n + Math.min(c, d)) * n + Math.max(c, d);
    let v = supports.get(key);
    if (v === undefined) {
      v = sideSupport(meet[a * n + c]!, meet[a * n + d]!);
      supports.set(key, v);
    }
    return v;
  };
  const frame: [number, number][] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      if (angleBetween(lines[a].theta, lines[b].theta) > PARALLEL_MAX) continue;
      for (let c = 0; c < n; c++) {
        if (c === a || c === b) continue;
        if (
          angleBetween(lines[a].theta, lines[c].theta) < CROSS_MIN ||
          angleBetween(lines[b].theta, lines[c].theta) < CROSS_MIN
        )
          continue;
        for (let d = c + 1; d < n; d++) {
          if (d === a || d === b) continue;
          if (angleBetween(lines[c].theta, lines[d].theta) > PARALLEL_MAX) continue;
          if (
            angleBetween(lines[a].theta, lines[d].theta) < CROSS_MIN ||
            angleBetween(lines[b].theta, lines[d].theta) < CROSS_MIN
          )
            continue;
          const pts = [meet[a * n + c], meet[a * n + d], meet[b * n + d], meet[b * n + c]];
          if (pts.some((p) => !p)) continue;
          if (
            pts.some(
              (p) => p![0] < -0.02 * w || p![1] < -0.02 * h || p![0] > 1.02 * w || p![1] > 1.02 * h,
            )
          )
            continue;
          const q = order(pts as [number, number][]);
          if (!convex(q)) continue;
          const area = Math.abs(quadArea(q)) / (w * h);
          if (area < AREA_MIN) continue;
          if (
            q.every(
              ([x, y], i) =>
                Math.abs(x - frame[i][0]) < FULL_FRAME * w &&
                Math.abs(y - frame[i][1]) < FULL_FRAME * h,
            )
          )
            continue;
          const sides = [
            supportOf(a, c, d),
            supportOf(b, c, d),
            supportOf(c, a, b),
            supportOf(d, a, b),
          ].sort((x, y) => x - y);
          const mean = (sides[0] + sides[1] + sides[2] + sides[3]) / 4;
          if (sides[0] < SIDE_MIN || sides[1] < SIDE_SECOND || mean < SIDE_MEAN) continue;
          const score = mean * Math.sqrt(area);
          if (!best || score > best.score) best = { q, min: sides[0], mean, area, score };
        }
      }
    }
  }
  if (trace)
    trace.best = best && {
      q: best.q.map(([x, y]) => [Math.round(x * k), Math.round(y * k)]),
      min: best.min,
      mean: best.mean,
    };
  if (!best) return undefined;
  const refined = refine(
    px,
    best.q.map(([x, y]) => [(x + 0.5) * k - 0.5, (y + 0.5) * k - 0.5] as [number, number]),
  );
  if (!refined) return undefined;
  let tilt = 0;
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = refined[i];
    const [x1, y1] = refined[(i + 1) % 4];
    const a = (Math.abs(Math.atan2(y1 - y0, x1 - x0)) * 180) / Math.PI;
    tilt = Math.max(tilt, Math.min(a % 90, 90 - (a % 90)));
  }
  if (tilt < TILT_MIN) return undefined;
  return { corners: refined, support: best.min, mean: best.mean, area: best.area, tilt };
}

function refine(px: Pixels, rough: [number, number][]): [number, number][] | undefined {
  const k = Math.max(1, Math.ceil(Math.max(px.width, px.height) / FINE));
  const img = shrink(px, k);
  const { w, h } = img;
  const v = gaussianBlur(img.v, w, h, 1);
  const q = rough.map(([x, y]) => [(x + 0.5) / k - 0.5, (y + 0.5) / k - 0.5] as [number, number]);
  const at = (x: number, y: number): number => {
    const x0 = Math.min(w - 2, Math.max(0, Math.floor(x)));
    const y0 = Math.min(h - 2, Math.max(0, Math.floor(y)));
    const fx = Math.min(1, Math.max(0, x - x0));
    const fy = Math.min(1, Math.max(0, y - y0));
    const i = y0 * w + x0;
    return (
      (1 - fy) * ((1 - fx) * v[i] + fx * v[i + 1]) + fy * ((1 - fx) * v[i + w] + fx * v[i + w + 1])
    );
  };

  const reach = Math.max(6, Math.round((2.5 * Math.max(px.width, px.height)) / WORK / k));
  const fitted: { px: number; py: number; dx: number; dy: number }[] = [];
  for (let side = 0; side < 4; side++) {
    const p = q[side];
    const r = q[(side + 1) % 4];
    const len = Math.hypot(r[0] - p[0], r[1] - p[1]);
    const ux = (r[0] - p[0]) / len;
    const uy = (r[1] - p[1]) / len;
    const nx = -uy;
    const ny = ux;
    const pts: { x: number; y: number; d: number }[] = [];
    for (let t = 0.06 * len; t <= 0.94 * len; t += 2) {
      const bx = p[0] + ux * t;
      const by = p[1] + uy * t;
      let top = 0;
      let ts = 0;
      const ds: number[] = [];
      for (let s = -reach; s <= reach; s++) {
        const d =
          at(bx + nx * (s + 1), by + ny * (s + 1)) - at(bx + nx * (s - 1), by + ny * (s - 1));
        ds.push(d);
        if (Math.abs(d) > Math.abs(top)) {
          top = d;
          ts = s;
        }
      }
      if (ts === -reach || ts === reach) continue;

      const i = ts + reach;
      const a = Math.abs(ds[i - 1]);
      const b = Math.abs(ds[i]);
      const c = Math.abs(ds[i + 1]);
      const den = a - 2 * b + c;
      const off = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
      pts.push({ x: bx + nx * (ts + off), y: by + ny * (ts + off), d: top });
    }
    if (pts.length < 8) return undefined;

    const sign = pts.reduce((s, pt) => s + pt.d, 0) >= 0 ? 1 : -1;
    const strengths = pts.map((pt) => Math.abs(pt.d)).sort((x, y) => x - y);
    const floor = 0.3 * strengths[Math.floor(strengths.length / 2)];
    let use = pts.filter((pt) => Math.sign(pt.d) === sign && Math.abs(pt.d) >= floor);
    if (use.length < 8) return undefined;
    let line = { px: 0, py: 0, dx: ux, dy: uy };
    for (let iter = 0; iter < 4; iter++) {
      let mx = 0;
      let my = 0;
      for (const pt of use) {
        mx += pt.x;
        my += pt.y;
      }
      mx /= use.length;
      my /= use.length;
      let sxx = 0;
      let sxy = 0;
      let syy = 0;
      for (const pt of use) {
        sxx += (pt.x - mx) ** 2;
        sxy += (pt.x - mx) * (pt.y - my);
        syy += (pt.y - my) ** 2;
      }
      const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      line = { px: mx, py: my, dx: Math.cos(ang), dy: Math.sin(ang) };
      const dist = (pt: { x: number; y: number }) =>
        Math.abs((pt.x - mx) * -line.dy + (pt.y - my) * line.dx);
      const limit = iter < 2 ? Math.max(FIT_NEAR, 2.5 * median(use.map(dist))) : FIT_NEAR;
      const next = pts.filter(
        (pt) => Math.sign(pt.d) === sign && Math.abs(pt.d) >= floor && dist(pt) <= limit,
      );
      if (next.length < 8) return undefined;
      use = next;
    }
    if (use.length < FIT_MIN * pts.length && use.length < 24) return undefined;
    fitted.push(line);
  }
  const corners: [number, number][] = [];
  for (let i = 0; i < 4; i++) {
    const a = fitted[(i + 3) % 4];
    const b = fitted[i];

    const det = a.dx * b.dy - a.dy * b.dx;
    if (Math.abs(det) < 1e-9) return undefined;
    const t = ((b.px - a.px) * b.dy - (b.py - a.py) * b.dx) / det;
    const x = a.px + a.dx * t;
    const y = a.py + a.dy * t;

    if (Math.hypot(x - q[i][0], y - q[i][1]) > 3 * reach) return undefined;
    corners.push([(x + 0.5) * k - 0.5, (y + 0.5) * k - 0.5]);
  }
  return corners;
}

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)] ?? 0;
}

function homography(from: [number, number][], to: [number, number][]): number[] {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i];
    const [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }

  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let j = c; j < 9; j++) A[r][j] -= f * A[c][j];
    }
  }
  return [...A.map((row, i) => row[8] / row[i]), 1];
}

export function rectifyQuad(px: Pixels, quad: Quad): Pixels {
  const [tl, tr, br, bl] = quad.corners;
  const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const w = Math.max(8, Math.round((dist(tl, tr) + dist(bl, br)) / 2));
  const h = Math.max(8, Math.round((dist(tl, bl) + dist(tr, br)) / 2));

  const m = homography(
    [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ],
    [
      [tl[0] + 0.5, tl[1] + 0.5],
      [tr[0] + 0.5, tr[1] + 0.5],
      [br[0] + 0.5, br[1] + 0.5],
      [bl[0] + 0.5, bl[1] + 0.5],
    ],
  );
  const sw = px.width;
  const sh = px.height;
  const src = px.data;
  const out = new Uint8ClampedArray(w * h * 4);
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
    for (let x = 0; x < w; x++) {
      const X = x + 0.5;
      const Y = y + 0.5;
      const den = m[6] * X + m[7] * Y + 1;
      const u = (m[0] * X + m[1] * Y + m[2]) / den - 0.5;
      const v = (m[3] * X + m[4] * Y + m[5]) / den - 0.5;
      const iu = Math.floor(u);
      const iv = Math.floor(v);
      weights(u - iu, wx);
      weights(v - iv, wy);
      let r = 0;
      let g = 0;
      let b = 0;
      for (let j = 0; j < 4; j++) {
        const row = Math.min(sh - 1, Math.max(0, iv - 1 + j)) * sw;
        for (let i = 0; i < 4; i++) {
          const p = (row + Math.min(sw - 1, Math.max(0, iu - 1 + i))) * 4;
          const wgt = wy[j] * wx[i];
          r += wgt * src[p];
          g += wgt * src[p + 1];
          b += wgt * src[p + 2];
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r + 0.5;
      out[o + 1] = g + 0.5;
      out[o + 2] = b + 0.5;
      out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}
