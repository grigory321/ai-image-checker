import { type Plane, plane, shrink } from './image';
import type { Measure } from './types';

function predictionEntropy(src: Plane): number {
  const { width, height, data } = src;
  const histogram = new Float64Array(511);

  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const i = y * width + x;
      const left = data[i - 1];
      const up = data[i - width];
      const corner = data[i - width - 1];
      const guess =
        corner >= Math.max(left, up)
          ? Math.min(left, up)
          : corner <= Math.min(left, up)
            ? Math.max(left, up)
            : left + up - corner;

      histogram[Math.round(data[i] - guess) + 255]++;
    }
  }

  const total = (width - 1) * (height - 1);

  return histogram.reduce(
    (bits, count) => (count ? bits - (count / total) * Math.log2(count / total) : bits),
    0,
  );
}

function enlarge(src: Plane, width: number, height: number): Plane {
  const out = plane(width, height);

  for (let y = 0; y < height; y++) {
    const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
    const y0 = Math.min(src.height - 2, Math.floor(fy));

    for (let x = 0; x < width; x++) {
      const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
      const x0 = Math.min(src.width - 2, Math.floor(fx));
      const i = y0 * src.width + x0;
      const top = src.data[i] + (src.data[i + 1] - src.data[i]) * (fx - x0);
      const bottom =
        src.data[i + src.width] +
        (src.data[i + src.width + 1] - src.data[i + src.width]) * (fx - x0);

      out.data[y * width + x] = top + (bottom - top) * (fy - y0);
    }
  }

  return out;
}

export function reconstruction(standard: Plane): Measure[] {
  const width = standard.width & ~1;
  const height = standard.height & ~1;
  if (width < 64 || height < 64) return [];

  const half = shrink(standard, width / 2, height / 2);
  const rebuilt = enlarge(half, width, height);
  let error = 0;
  let detail = 0;

  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const i = y * standard.width + x;
      error += (standard.data[i] - rebuilt.data[y * width + x]) ** 2;
      detail +=
        (standard.data[i] - standard.data[i - 1]) ** 2 +
        (standard.data[i] - standard.data[i - standard.width]) ** 2;
    }
  }

  const fine = predictionEntropy(standard);

  return [
    { id: 'codingCost', value: fine },
    { id: 'codingScale', value: fine - predictionEntropy(half) },
    { id: 'resampleError', value: Math.log((error + 1) / (detail + 1)) },
  ];
}
