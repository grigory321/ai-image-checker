import { mulberry32 } from '../phasetest';
import { type Plane, sobel } from './image';
import { quantile } from './stats';
import type { Measure, Segment } from './types';

const ALIGNED = Math.PI / 8;
const MIN_PIXELS = 12;
const MIN_LENGTH = 0.05;
const MAX_WIDTH = 1.5;
const INLIER = (2.5 * Math.PI) / 180;
const ROUNDS = 500;
const FAMILIES = 3;
const MIN_FAMILY = 5;
const MIN_SEGMENTS = 12;
const DEGREES = 180 / Math.PI;

type Vector = [number, number, number];

interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  length: number;
  family: number;
}

const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

function unit(v: Vector): Vector {
  const norm = Math.hypot(v[0], v[1], v[2]) || 1;

  return [v[0] / norm, v[1] / norm, v[2] / norm];
}

const through = (line: Line): Vector => unit(cross([line.x1, line.y1, 1], [line.x2, line.y2, 1]));

function detect(sketch: Plane): Line[] {
  const { width, height } = sketch;
  const { gx, gy } = sobel(sketch);
  const strength = gx.data.map((x, i) => Math.hypot(x, gy.data[i]));
  const threshold = Math.max(3, quantile(strength, 0.85));
  const seeds = Array.from(strength.keys())
    .filter((i) => strength[i] >= threshold)
    .sort((a, b) => strength[b] - strength[a]);
  const used = new Uint8Array(strength.length);
  const scale = Math.max(width, height) / 2;
  const lines: Line[] = [];

  for (const seed of seeds) {
    if (used[seed]) continue;

    const region = [seed];
    let cos = gx.data[seed] / strength[seed];
    let sin = gy.data[seed] / strength[seed];
    used[seed] = 1;

    for (let next = 0; next < region.length; next++) {
      const x = region[next] % width;
      const y = (region[next] - x) / width;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 1 || ny < 1 || nx >= width - 1 || ny >= height - 1) continue;

          const i = ny * width + nx;
          if (used[i] || strength[i] < threshold) continue;

          const along = (gx.data[i] * cos + gy.data[i] * sin) / strength[i];
          if (along < Math.cos(ALIGNED) * Math.hypot(cos, sin)) continue;

          used[i] = 1;
          region.push(i);
          cos += gx.data[i] / strength[i];
          sin += gy.data[i] / strength[i];
        }
      }
    }

    if (region.length < MIN_PIXELS) continue;

    let weight = 0;
    let mx = 0;
    let my = 0;

    for (const i of region) {
      weight += strength[i];
      mx += strength[i] * (i % width);
      my += strength[i] * Math.floor(i / width);
    }

    mx /= weight;
    my /= weight;

    let xx = 0;
    let yy = 0;
    let xy = 0;

    for (const i of region) {
      const dx = (i % width) - mx;
      const dy = Math.floor(i / width) - my;
      xx += strength[i] * dx * dx;
      yy += strength[i] * dy * dy;
      xy += strength[i] * dx * dy;
    }

    const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
    const ax = Math.cos(angle);
    const ay = Math.sin(angle);
    const across = (xx * ay * ay - 2 * xy * ax * ay + yy * ax * ax) / weight;
    let low = 0;
    let high = 0;

    for (const i of region) {
      const t = ((i % width) - mx) * ax + (Math.floor(i / width) - my) * ay;
      low = Math.min(low, t);
      high = Math.max(high, t);
    }

    if ((high - low) / (2 * scale) < MIN_LENGTH || Math.sqrt(Math.max(0, across)) > MAX_WIDTH)
      continue;

    lines.push({
      x1: (mx + low * ax - width / 2) / scale,
      y1: (my + low * ay - height / 2) / scale,
      x2: (mx + high * ax - width / 2) / scale,
      y2: (my + high * ay - height / 2) / scale,
      length: (high - low) / scale,
      family: -1,
    });
  }

  return lines;
}

function miss(line: Line, point: Vector): number {
  const mx = (line.x1 + line.x2) / 2;
  const my = (line.y1 + line.y2) / 2;
  const dx = point[0] - mx * point[2];
  const dy = point[1] - my * point[2];
  const sine =
    Math.abs(dx * (line.y2 - line.y1) - dy * (line.x2 - line.x1)) /
    (Math.hypot(dx, dy) * line.length || 1);

  return Math.asin(Math.min(1, sine));
}

function refine(lines: Line[]): Vector {
  const m = new Float64Array(9);
  let trace = 0;

  for (const line of lines) {
    const l = through(line);

    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) m[i * 3 + j] += line.length * l[i] * l[j];
    }
  }

  for (let i = 0; i < 3; i++) trace += m[i * 4];

  let v: Vector = [1, 1, 1];

  for (let round = 0; round < 80; round++) {
    v = unit([
      trace * v[0] - (m[0] * v[0] + m[1] * v[1] + m[2] * v[2]),
      trace * v[1] - (m[3] * v[0] + m[4] * v[1] + m[5] * v[2]),
      trace * v[2] - (m[6] * v[0] + m[7] * v[1] + m[8] * v[2]),
    ]);
  }

  return v;
}

function strongest(
  pool: Line[],
  random: () => number,
): { point: Vector; members: Line[] } | undefined {
  const total = pool.reduce((sum, line) => sum + line.length, 0);
  const pick = (): Line => {
    let at = random() * total;

    return pool.find((line) => (at -= line.length) <= 0) ?? pool[pool.length - 1];
  };
  let best: Line[] = [];

  for (let round = 0; round < ROUNDS; round++) {
    const a = pick();
    const b = pick();
    if (a === b) continue;

    const point = cross(through(a), through(b));
    if (Math.hypot(point[0], point[1], point[2]) < 1e-6) continue;

    const members = pool.filter((line) => miss(line, point) < INLIER);
    if (
      members.reduce((sum, line) => sum + line.length, 0) >
      best.reduce((sum, line) => sum + line.length, 0)
    ) {
      best = members;
    }
  }

  if (best.length < MIN_FAMILY) return undefined;

  const point = refine(best);
  const members = pool.filter((line) => miss(line, point) < INLIER);

  return members.length >= MIN_FAMILY ? { point: refine(members), members } : undefined;
}

const between = (a: Vector, b: Vector): number =>
  Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * DEGREES;

function conflict(members: Line[]): number | undefined {
  const xs = members.map((line) => (line.x1 + line.x2) / 2);
  const ys = members.map((line) => (line.y1 + line.y2) / 2);
  const wide = quantile(xs, 0.9) - quantile(xs, 0.1) >= quantile(ys, 0.9) - quantile(ys, 0.1);
  const along = wide ? xs : ys;
  const middle = quantile(along, 0.5);
  const near = members.filter((_, i) => along[i] <= middle);
  const far = members.filter((_, i) => along[i] > middle);

  return near.length >= MIN_FAMILY && far.length >= MIN_FAMILY
    ? between(refine(near), refine(far))
    : undefined;
}

function focalSpread(points: Vector[]): number | undefined {
  const squares: number[] = [];

  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const depth = points[i][2] * points[j][2];
      if (Math.abs(depth) < 1e-4) continue;

      squares.push(-(points[i][0] * points[j][0] + points[i][1] * points[j][1]) / depth);
    }
  }

  if (squares.length < 2) return undefined;
  if (squares.some((square) => square <= 0)) return 3;

  return Math.min(3, Math.log(Math.max(...squares) / Math.min(...squares)));
}

export function geometry(sketch: Plane): { measures: Measure[]; segments: Segment[] } {
  const lines = detect(sketch);
  const scale = Math.max(sketch.width, sketch.height) / 2;
  const segments = (): Segment[] =>
    lines.map((line) => ({
      x1: (line.x1 * scale + sketch.width / 2) / sketch.width,
      y1: (line.y1 * scale + sketch.height / 2) / sketch.height,
      x2: (line.x2 * scale + sketch.width / 2) / sketch.width,
      y2: (line.y2 * scale + sketch.height / 2) / sketch.height,
      family: line.family,
    }));

  if (lines.length < MIN_SEGMENTS) return { measures: [], segments: segments() };

  const random = mulberry32(lines.length);
  const total = lines.reduce((sum, line) => sum + line.length, 0);
  const families: { point: Vector; members: Line[] }[] = [];

  for (let family = 0; family < FAMILIES; family++) {
    const found = strongest(
      lines.filter((line) => line.family < 0),
      random,
    );
    if (!found) break;

    found.members.forEach((line) => (line.family = family));
    families.push(found);
  }

  if (families.length === 0)
    return { measures: [{ id: 'vanishingSupport', value: 0 }], segments: segments() };

  const explained = families.flatMap((family) =>
    family.members.map((line) => [line, family.point] as const),
  );
  const weight = explained.reduce((sum, [line]) => sum + line.length, 0);
  const residual =
    explained.reduce((sum, [line, point]) => sum + line.length * miss(line, point), 0) / weight;
  const split = conflict(families[0].members);
  const focal = focalSpread(families.map((family) => family.point));
  const measures: Measure[] = [
    { id: 'vanishingSupport', value: weight / total },
    { id: 'vanishingResidual', value: residual * DEGREES },
  ];

  if (split !== undefined) measures.push({ id: 'perspectiveConflict', value: split });
  if (focal !== undefined) measures.push({ id: 'cameraConsistency', value: focal });

  return { measures, segments: segments() };
}
