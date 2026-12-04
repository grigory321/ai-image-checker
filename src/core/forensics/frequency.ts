import { fft2dRect, powerSpectrum } from '../fft';
import { type Plane, blur, dct8, sobel } from './image';
import { correlation, heaviness, mean } from './stats';
import type { Measure } from './types';

export const TILE = 256;
const HALF = TILE / 2;
const FIT_RINGS = [10, 90] as const;
const TAIL_RINGS = [102, 126] as const;
const PEAK_RINGS = [16, 120] as const;
const JPEG_PERIOD = TILE / 8;
const MAX_LAG = 40;
const DCT_BANDS = [1, 8, 9, 2, 16];
const DECIBEL = 10 / Math.LN10;

const HANN = Float64Array.from(
  { length: TILE },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / TILE),
);

function tileOrigins(src: Plane): [number, number][] {
  const across = Math.min(4, Math.floor(src.width / TILE));
  const down = Math.min(3, Math.floor(src.height / TILE));
  const origins: [number, number][] = [];

  for (let j = 0; j < down; j++) {
    for (let i = 0; i < across; i++) {
      origins.push([
        Math.round(((i + 0.5) * src.width) / across - HALF),
        Math.round(((j + 0.5) * src.height) / down - HALF),
      ]);
    }
  }

  return origins;
}

export function welch(src: Plane): Float64Array | undefined {
  const origins = tileOrigins(src);
  if (origins.length === 0) return undefined;

  const power = new Float64Array(TILE * TILE);
  const tile = new Float64Array(TILE * TILE);

  for (const [ox, oy] of origins) {
    let sum = 0;

    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const value = src.data[(oy + y) * src.width + ox + x];
        tile[y * TILE + x] = value;
        sum += value;
      }
    }

    const level = sum / tile.length;
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++)
        tile[y * TILE + x] = (tile[y * TILE + x] - level) * HANN[x] * HANN[y];
    }

    const spectrum = powerSpectrum(tile, TILE);
    for (let i = 0; i < power.length; i++) power[i] += spectrum[i] / origins.length;
  }

  return power;
}

const signed = (k: number): number => (k < HALF ? k : k - TILE);

function rings(power: Float64Array): Float64Array {
  const sums = new Float64Array(HALF);
  const counts = new Float64Array(HALF);

  for (let ky = 0; ky < TILE; ky++) {
    for (let kx = 0; kx < TILE; kx++) {
      const ring = Math.floor(Math.hypot(signed(kx), signed(ky)));
      if (ring >= HALF) continue;

      sums[ring] += power[ky * TILE + kx];
      counts[ring]++;
    }
  }

  return sums.map((sum, ring) => Math.log(sum / Math.max(1, counts[ring]) + 1e-12));
}

function spectrumShape(profile: Float64Array): { slope: number; tail: number } {
  const xs: number[] = [];
  const ys: number[] = [];

  for (let ring = FIT_RINGS[0]; ring <= FIT_RINGS[1]; ring++) {
    xs.push(Math.log(ring / TILE));
    ys.push(profile[ring]);
  }

  const mx = mean(xs);
  const my = mean(ys);
  const slope =
    xs.reduce((sum, x, i) => sum + (x - mx) * (ys[i] - my), 0) /
    xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
  let tail = 0;

  for (let ring = TAIL_RINGS[0]; ring <= TAIL_RINGS[1]; ring++) {
    tail += profile[ring] - (my + slope * (Math.log(ring / TILE) - mx));
  }

  return { slope, tail: (tail / (TAIL_RINGS[1] - TAIL_RINGS[0] + 1)) * DECIBEL };
}

function spectrumDetail(
  power: Float64Array,
  profile: Float64Array,
): { peak: number; anisotropy: number } {
  const nearJpeg = (k: number): boolean =>
    Math.abs(((k + JPEG_PERIOD / 2) % JPEG_PERIOD) - JPEG_PERIOD / 2) <= 1;
  let peak = 0;
  let axis = 0;
  let axisCount = 0;
  let diagonal = 0;
  let diagonalCount = 0;

  for (let ky = 0; ky < TILE; ky++) {
    for (let kx = 0; kx < TILE; kx++) {
      const fx = Math.abs(signed(kx));
      const fy = Math.abs(signed(ky));
      const ring = Math.floor(Math.hypot(fx, fy));
      if (ring < PEAK_RINGS[0] || ring > PEAK_RINGS[1]) continue;

      const relative = Math.log(power[ky * TILE + kx] + 1e-12) - profile[ring];
      const angle = Math.atan2(Math.min(fx, fy), Math.max(fx, fy));

      if (fx > 2 && fy > 2 && !(nearJpeg(fx) && nearJpeg(fy))) peak = Math.max(peak, relative);
      if (ring < HALF / 2) continue;

      if (angle < Math.PI / 12) {
        axis += relative;
        axisCount++;
      } else if (angle > Math.PI / 6) {
        diagonal += relative;
        diagonalCount++;
      }
    }
  }

  return {
    peak: peak * DECIBEL,
    anisotropy: (axis / Math.max(1, axisCount) - diagonal / Math.max(1, diagonalCount)) * DECIBEL,
  };
}

function residualAutocorrelation(power: Float64Array): { peak: number; neighbour: number } {
  const re = new Float64Array(TILE * TILE);
  const im = new Float64Array(TILE * TILE);

  for (let ky = 0; ky < TILE; ky++) {
    for (let kx = 0; kx < TILE; kx++) {
      const smooth =
        ((1 + Math.cos((2 * Math.PI * kx) / TILE)) / 2) *
        ((1 + Math.cos((2 * Math.PI * ky) / TILE)) / 2);
      re[ky * TILE + kx] = power[ky * TILE + kx] * (1 - smooth) ** 2;
    }
  }

  fft2dRect(re, im, TILE, TILE);

  const at = (dx: number, dy: number): number =>
    re[((dy + TILE) % TILE) * TILE + ((dx + TILE) % TILE)] / re[0];
  let peak = 0;

  for (let dy = -MAX_LAG; dy <= MAX_LAG; dy++) {
    for (let dx = 0; dx <= MAX_LAG; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 2) continue;
      if (dx % 8 === 0 && dy % 8 === 0) continue;

      peak = Math.max(peak, at(dx, dy));
    }
  }

  return { peak, neighbour: (at(1, 0) + at(0, 1)) / 2 };
}

interface Haar {
  width: number;
  height: number;
  low: Float32Array;
  diagonal: Float32Array;
}

function haar(data: Float32Array, width: number, height: number): Haar {
  const w = width >> 1;
  const h = height >> 1;
  const low = new Float32Array(w * h);
  const diagonal = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 2 * y * width + 2 * x;
      const a = data[i];
      const b = data[i + 1];
      const c = data[i + width];
      const d = data[i + width + 1];

      low[y * w + x] = (a + b + c + d) / 2;
      diagonal[y * w + x] = (a - b - c + d) / 2;
    }
  }

  return { width: w, height: h, low, diagonal };
}

function wavelet(src: Plane): Measure[] {
  const fine = haar(src.data, src.width, src.height);
  const coarse = haar(fine.low, fine.width, fine.height);
  const energy = (values: Float32Array): number => mean(values.map((v) => v * v)) + 1e-6;
  const children = new Float32Array(coarse.diagonal.length);

  for (let y = 0; y < coarse.height; y++) {
    for (let x = 0; x < coarse.width; x++) {
      const i = 2 * y * fine.width + 2 * x;
      children[y * coarse.width + x] =
        Math.abs(fine.diagonal[i]) +
        Math.abs(fine.diagonal[i + 1]) +
        Math.abs(fine.diagonal[i + fine.width]) +
        Math.abs(fine.diagonal[i + fine.width + 1]);
    }
  }

  return [
    { id: 'waveletKurtosis', value: heaviness(fine.diagonal) },
    { id: 'waveletScale', value: Math.log(energy(fine.diagonal) / energy(coarse.diagonal)) },
    { id: 'waveletParent', value: correlation(coarse.diagonal.map(Math.abs), children) },
  ];
}

function dctShape(src: Plane): Measure[] {
  const columns = Math.floor((src.width - 4) / 8);
  const rows = Math.floor((src.height - 4) / 8);
  const bands = DCT_BANDS.map(() => new Float32Array(columns * rows));
  const block = new Float32Array(64);
  const coeffs = new Float32Array(64);

  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < columns; bx++) {
      for (let i = 0; i < 64; i++) {
        block[i] = src.data[(4 + by * 8 + (i >> 3)) * src.width + 4 + bx * 8 + (i & 7)];
      }

      dct8(block, coeffs);
      DCT_BANDS.forEach((band, index) => (bands[index][by * columns + bx] = coeffs[band]));
    }
  }

  return [{ id: 'dctKurtosis', value: mean(bands.map(heaviness)) }];
}

function edges(src: Plane): Measure[] {
  const fine = sobel(src);
  const coarse = sobel(blur(blur(src)));
  const strength = fine.gx.data.map((gx, i) => Math.hypot(gx, fine.gy.data[i]));
  const sorted = Float32Array.from(strength).sort();
  const threshold = sorted[Math.floor(sorted.length * 0.98)];
  let sharpness = 0;
  let count = 0;

  for (let i = 0; i < strength.length; i++) {
    if (strength[i] < threshold || strength[i] === 0) continue;

    sharpness += Math.log(strength[i] / (Math.hypot(coarse.gx.data[i], coarse.gy.data[i]) + 0.05));
    count++;
  }

  return [
    { id: 'gradientKurtosis', value: (heaviness(fine.gx.data) + heaviness(fine.gy.data)) / 2 },
    { id: 'edgeSharpness', value: count ? sharpness / count : 0 },
  ];
}

export function frequency(standard: Plane): Measure[] {
  const power = welch(standard);
  if (!power) return [];

  const profile = rings(power);
  const shape = spectrumShape(profile);
  const detail = spectrumDetail(power, profile);
  const repeats = residualAutocorrelation(power);

  return [
    { id: 'spectrumSlope', value: shape.slope },
    { id: 'spectrumTail', value: shape.tail },
    { id: 'spectrumPeak', value: detail.peak },
    { id: 'spectrumAnisotropy', value: detail.anisotropy },
    { id: 'autocorrPeak', value: repeats.peak },
    { id: 'noiseCorrelation', value: repeats.neighbour },
    ...wavelet(standard),
    ...dctShape(standard),
    ...edges(standard),
  ];
}
