import type { Pixels } from '../types';

export interface Plane {
  width: number;
  height: number;
  data: Float32Array;
}

export interface Frame {
  width: number;
  height: number;
  red: Plane;
  green: Plane;
  blue: Plane;
  standard: Plane;
  sketch: Plane;
}

export const STANDARD_SIDE = 1024;
const SKETCH_SIDE = 640;
const STANDARD_QUALITY = 90;

const LUMA_TABLE = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

const COSINES = Float32Array.from({ length: 64 }, (_, i) => {
  const k = i >> 3;
  const n = i & 7;

  return Math.cos(((2 * n + 1) * k * Math.PI) / 16) * (k === 0 ? Math.SQRT1_2 : 1) * 0.5;
});

export const plane = (width: number, height: number): Plane => ({
  width,
  height,
  data: new Float32Array(width * height),
});

export function crop(src: Plane, x: number, y: number, width: number, height: number): Plane {
  const out = plane(width, height);

  for (let row = 0; row < height; row++) {
    const from = (y + row) * src.width + x;
    out.data.set(src.data.subarray(from, from + width), row * width);
  }

  return out;
}

function shrinkRows(src: Plane, width: number): Plane {
  const out = plane(width, src.height);
  const step = src.width / width;

  for (let x = 0; x < width; x++) {
    const from = x * step;
    const to = from + step;
    const first = Math.floor(from);
    const last = Math.min(src.width - 1, Math.ceil(to) - 1);

    for (let y = 0; y < src.height; y++) {
      let sum = 0;

      for (let sx = first; sx <= last; sx++) {
        const weight = Math.min(to, sx + 1) - Math.max(from, sx);
        sum += src.data[y * src.width + sx] * weight;
      }

      out.data[y * width + x] = sum / step;
    }
  }

  return out;
}

function transpose(src: Plane): Plane {
  const out = plane(src.height, src.width);

  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) out.data[x * src.height + y] = src.data[y * src.width + x];
  }

  return out;
}

export function shrink(src: Plane, width: number, height: number): Plane {
  const narrow = width < src.width ? shrinkRows(src, width) : src;

  return height < narrow.height ? transpose(shrinkRows(transpose(narrow), height)) : narrow;
}

export function fit(src: Plane, side: number): Plane {
  const scale = Math.min(1, side / Math.max(src.width, src.height));

  return shrink(src, Math.round(src.width * scale), Math.round(src.height * scale));
}

export function blur(src: Plane): Plane {
  const { width, height, data } = src;
  const rows = plane(width, height);
  const out = plane(width, height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const left = data[x > 0 ? i - 1 : i];
      const right = data[x < width - 1 ? i + 1 : i];
      rows.data[i] = (left + 2 * data[i] + right) / 4;
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const up = rows.data[y > 0 ? i - width : i];
      const down = rows.data[y < height - 1 ? i + width : i];
      out.data[i] = (up + 2 * rows.data[i] + down) / 4;
    }
  }

  return out;
}

export function highpass(src: Plane): Plane {
  const smooth = blur(src);
  const out = plane(src.width, src.height);

  for (let i = 0; i < out.data.length; i++) out.data[i] = src.data[i] - smooth.data[i];

  return out;
}

export function sobel(src: Plane): { gx: Plane; gy: Plane } {
  const { width, height, data } = src;
  const gx = plane(width, height);
  const gy = plane(width, height);

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const a = data[i - width - 1];
      const b = data[i - width];
      const c = data[i - width + 1];
      const d = data[i - 1];
      const f = data[i + 1];
      const g = data[i + width - 1];
      const h = data[i + width];
      const k = data[i + width + 1];

      gx.data[i] = (c + 2 * f + k - a - 2 * d - g) / 8;
      gy.data[i] = (g + 2 * h + k - a - 2 * b - c) / 8;
    }
  }

  return { gx, gy };
}

export function dct8(block: Float32Array, out: Float32Array, inverse = false): void {
  const tmp = new Float32Array(64);

  for (let pass = 0; pass < 2; pass++) {
    const from = pass === 0 ? block : tmp;
    const to = pass === 0 ? tmp : out;

    for (let line = 0; line < 8; line++) {
      for (let k = 0; k < 8; k++) {
        let sum = 0;

        for (let n = 0; n < 8; n++) {
          const sample = pass === 0 ? from[line * 8 + n] : from[n * 8 + line];
          sum += sample * (inverse ? COSINES[n * 8 + k] : COSINES[k * 8 + n]);
        }

        if (pass === 0) to[line * 8 + k] = sum;
        else to[k * 8 + line] = sum;
      }
    }
  }
}

export function jpegRoundTrip(src: Plane, quality: number): Plane {
  const scale = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  const steps = LUMA_TABLE.map((q) => Math.max(1, Math.round((q * scale) / 100)));
  const width = src.width & ~7;
  const height = src.height & ~7;
  const out = plane(width, height);
  const block = new Float32Array(64);
  const coeffs = new Float32Array(64);

  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      for (let i = 0; i < 64; i++) {
        block[i] = src.data[(by + (i >> 3)) * src.width + bx + (i & 7)] - 128;
      }

      dct8(block, coeffs);
      for (let i = 0; i < 64; i++) coeffs[i] = Math.round(coeffs[i] / steps[i]) * steps[i];
      dct8(coeffs, block, true);

      for (let i = 0; i < 64; i++) {
        const value = Math.round(block[i] + 128);
        out.data[(by + (i >> 3)) * width + bx + (i & 7)] = Math.min(255, Math.max(0, value));
      }
    }
  }

  return out;
}

export function prepare(px: Pixels): Frame {
  const { width, height, data } = px;
  const red = plane(width, height);
  const green = plane(width, height);
  const blue = plane(width, height);
  const luma = plane(width, height);

  for (let i = 0, p = 0; i < luma.data.length; i++, p += 4) {
    red.data[i] = data[p];
    green.data[i] = data[p + 1];
    blue.data[i] = data[p + 2];
    luma.data[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  return {
    width,
    height,
    red,
    green,
    blue,
    standard: jpegRoundTrip(fit(luma, STANDARD_SIDE), STANDARD_QUALITY),
    sketch: fit(luma, SKETCH_SIDE),
  };
}
