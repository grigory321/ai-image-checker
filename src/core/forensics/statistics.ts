import { TILE, welch } from './frequency';
import { type Frame, type Plane, STANDARD_SIDE, dct8, fit, plane } from './image';
import { WEIGHTS } from './weights';

const LEVELS = 5;
const REACH = (LEVELS - 1) / 2;
const SATURATION = [0.1, 0.25, 0.5, 0.75, 0.9, 0.99];
const VARIANCE = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95];
const GRADIENT = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128];
const TONES = 16;

function combine(a: Plane, b: Plane, mix: (a: number, b: number) => number): Plane {
  const out = plane(a.width, a.height);

  for (let i = 0; i < out.data.length; i++) out.data[i] = mix(a.data[i], b.data[i]);

  return out;
}

function profile(src: Plane, bins: number): number[] {
  const power = welch(src);
  const sums = new Float64Array(bins);
  const counts = new Float64Array(bins);
  const half = TILE / 2;

  if (!power) return Array.from(sums);

  for (let ky = 0; ky < TILE; ky++) {
    for (let kx = 0; kx < TILE; kx++) {
      const radius = Math.hypot(kx < half ? kx : kx - TILE, ky < half ? ky : ky - TILE);
      const bin = Math.floor(((radius - 2) / (half - 2)) * bins);
      if (radius < 2 || bin >= bins) continue;

      sums[bin] += power[ky * TILE + kx];
      counts[bin]++;
    }
  }

  return Array.from(sums, (sum, bin) => Math.log(sum / counts[bin] + 1e-6));
}

function cooccurrence(src: Plane, step: number): number[] {
  const { width, height, data } = src;
  const counts = new Float64Array(LEVELS ** 3);
  let total = 0;

  for (const [stride, across, down] of [
    [1, width, height],
    [width, height, width],
  ]) {
    const line = stride === 1 ? width : 1;
    const level = (i: number): number => {
      const residual = data[i] - (data[i - stride] + data[i + stride]) / 2;

      return Math.min(REACH, Math.max(-REACH, Math.round(residual / step))) + REACH;
    };

    for (let row = 0; row < down; row++) {
      for (let k = 1; k < across - 3; k++) {
        const i = row * line + k * stride;

        counts[(level(i) * LEVELS + level(i + stride)) * LEVELS + level(i + 2 * stride)]++;
        total++;
      }
    }
  }

  return Array.from(counts, (count) => Math.log(count / total + 1e-5));
}

function coefficients(src: Plane): number[] {
  const block = new Float32Array(64);
  const out = new Float32Array(64);
  const sum = new Float64Array(64);
  const second = new Float64Array(64);
  const blocks: Float32Array[] = [];

  for (let y = 0; y + 8 <= src.height; y += 8) {
    for (let x = 0; x + 8 <= src.width; x += 8) {
      for (let row = 0; row < 8; row++) {
        block.set(
          src.data.subarray((y + row) * src.width + x, (y + row) * src.width + x + 8),
          row * 8,
        );
      }

      dct8(block, out);
      blocks.push(out.slice());
      for (let k = 0; k < 64; k++) {
        sum[k] += out[k];
        second[k] += out[k] * out[k];
      }
    }
  }

  const spread: number[] = [];
  const peaked: number[] = [];

  for (let k = 1; k < 64; k++) {
    const mean = sum[k] / blocks.length;
    const variance = second[k] / blocks.length - mean * mean;
    const fourth = blocks.reduce((total, item) => total + (item[k] - mean) ** 4, 0) / blocks.length;

    spread.push(Math.log(Math.sqrt(variance) + 1e-3));
    peaked.push(Math.log(fourth / (variance * variance + 1e-9)));
  }

  return [...spread, ...peaked];
}

function detail(src: Plane): Float32Array {
  const { width, height, data } = src;
  const out = new Float32Array((width - 2) * (height - 2));

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;

      out[(y - 1) * (width - 2) + x - 1] =
        data[i] - (data[i - 1] + data[i + 1] + data[i - width] + data[i + width]) / 4;
    }
  }

  return out;
}

function energy(values: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i] * values[i];

  return Math.sqrt(sum / values.length);
}

function agreement(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];

  return sum / a.length / (energy(a) * energy(b) + 1e-9);
}

function quantiles(values: Float32Array, at: number[]): number[] {
  const sorted = values.slice().sort();

  return at.map((q) => sorted[Math.round(q * (sorted.length - 1))]);
}

function share(values: ArrayLike<number>, edges: number[]): number[] {
  const counts = new Float64Array(edges.length + 1);

  for (let i = 0; i < values.length; i++) {
    let bin = 0;
    while (bin < edges.length && values[i] >= edges[bin]) bin++;
    counts[bin]++;
  }

  return Array.from(counts, (count) => count / values.length);
}

function colour([red, green, blue]: Plane[], luma: Plane, cb: Plane, cr: Plane): number[] {
  const { width, height } = luma;
  const [r, g, b, y] = [red, green, blue, luma].map(detail);
  const saturation = new Float32Array(width * height);
  let bright = 0;
  let dark = 0;

  for (let i = 0; i < saturation.length; i++) {
    const high = Math.max(red.data[i], green.data[i], blue.data[i]);
    const low = Math.min(red.data[i], green.data[i], blue.data[i]);

    saturation[i] = (high - low) / (high + 1);
    if (high >= 254) bright++;
    if (low <= 1) dark++;
  }

  const average = saturation.reduce((sum, value) => sum + value, 0) / saturation.length;
  const variance = new Float32Array((width >> 3) * (height >> 3));
  const gradient = new Float32Array((width - 1) * (height - 1));

  for (let by = 0; by < height >> 3; by++) {
    for (let bx = 0; bx < width >> 3; bx++) {
      let sum = 0;
      let second = 0;

      for (let k = 0; k < 64; k++) {
        const value = luma.data[(by * 8 + (k >> 3)) * width + bx * 8 + (k & 7)];
        sum += value;
        second += value * value;
      }

      variance[by * (width >> 3) + bx] = Math.log(second / 64 - (sum / 64) ** 2 + 1e-2);
    }
  }

  for (let py = 0; py < height - 1; py++) {
    for (let px = 0; px < width - 1; px++) {
      const i = py * width + px;

      gradient[py * (width - 1) + px] = Math.hypot(
        luma.data[i + width] - luma.data[i],
        luma.data[i + 1] - luma.data[i],
      );
    }
  }

  return [
    agreement(r, g),
    agreement(g, b),
    agreement(r, b),
    Math.log(energy(r) / energy(g)),
    Math.log(energy(b) / energy(g)),
    Math.log(energy(detail(cb)) / energy(y)),
    Math.log(energy(detail(cr)) / energy(y)),
    ...quantiles(saturation, SATURATION),
    average,
    Math.sqrt(
      saturation.reduce((sum, value) => sum + (value - average) ** 2, 0) / saturation.length,
    ),
    bright / saturation.length,
    dark / saturation.length,
    ...share(
      luma.data,
      Array.from({ length: TONES - 1 }, (_, i) => ((i + 1) * 256) / TONES),
    ),
    ...quantiles(variance, VARIANCE),
    ...share(gradient, GRADIENT).map((part) => Math.log(part + 1e-6)),
  ];
}

export function statistics(frame: Frame): Float32Array {
  const channels = [frame.red, frame.green, frame.blue].map((channel) =>
    fit(channel, STANDARD_SIDE),
  );
  const [red, green, blue] = channels;
  const luma = combine(
    combine(red, green, (r, g) => 0.299 * r + 0.587 * g),
    blue,
    (sum, b) => sum + 0.114 * b,
  );
  const cb = combine(blue, luma, (b, y) => b - y);
  const cr = combine(red, luma, (r, y) => r - y);

  return Float32Array.from(
    [
      ...profile(luma, 32),
      ...profile(cb, 16),
      ...profile(cr, 16),
      ...cooccurrence(luma, 1),
      ...cooccurrence(luma, 3),
      ...cooccurrence(cb, 1),
      ...coefficients(luma),
      ...colour(channels, luma, cb, cr),
    ],
    (value) => (Number.isFinite(value) ? value : 0),
  );
}

const decode = (text: string): Float32Array =>
  new Float32Array(Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0)).buffer);

export function classify(features: Float32Array): number {
  const [mean, spread, first, firstBias, second, secondBias] = [
    WEIGHTS.mean,
    WEIGHTS.spread,
    WEIGHTS.first,
    WEIGHTS.firstBias,
    WEIGHTS.second,
    WEIGHTS.secondBias,
  ].map(decode);
  const scaled = features.map((value, i) => (value - mean[i]) / spread[i]);

  return firstBias.reduce((score, bias, unit) => {
    let sum = bias;
    for (let i = 0; i < scaled.length; i++) sum += first[unit * scaled.length + i] * scaled[i];

    return score + second[unit] * Math.max(0, sum);
  }, secondBias[0]);
}
