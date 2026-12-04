import type { Plane } from './image';
import { median, spread } from './stats';
import type { Heatmap, Measure } from './types';

const BLOCK = 32;
const MIN_BLOCKS = 24;
const OUTLIER = 3.5;
const FULL = 6;

function tilt(src: Plane, bx: number, by: number): number | undefined {
  let level = 0;
  let fine = 0;
  let coarse = 0;

  for (let y = 0; y < BLOCK; y += 4) {
    for (let x = 0; x < BLOCK; x += 4) {
      const sums = [0, 0, 0, 0];

      for (let q = 0; q < 4; q++) {
        const i = (by + y + (q >> 1) * 2) * src.width + bx + x + (q & 1) * 2;
        const a = src.data[i];
        const b = src.data[i + 1];
        const c = src.data[i + src.width];
        const d = src.data[i + src.width + 1];

        fine += ((a - b - c + d) / 2) ** 2;
        sums[q] = (a + b + c + d) / 2;
      }

      coarse += ((sums[0] - sums[1] - sums[2] + sums[3]) / 2) ** 2;
      level += (sums[0] + sums[1] + sums[2] + sums[3]) / 8;
    }
  }

  level /= (BLOCK / 4) ** 2;
  if (level < 16 || level > 240 || coarse < BLOCK) return undefined;

  return Math.log((fine / 4 + 1) / (coarse + 1));
}

export function local(standard: Plane): { measures: Measure[]; heatmap?: Heatmap } {
  const cols = Math.floor(standard.width / BLOCK);
  const rows = Math.floor(standard.height / BLOCK);
  const tilts = Array.from({ length: cols * rows }, (_, i) =>
    tilt(standard, (i % cols) * BLOCK, Math.floor(i / cols) * BLOCK),
  );
  const known = tilts.filter((value): value is number => value !== undefined);
  if (known.length < MIN_BLOCKS) return { measures: [] };

  const centre = median(known);
  const width = spread(known) + 0.05;
  const scores = tilts.map((value) => (value === undefined ? 0 : Math.abs(value - centre) / width));
  const values = new Uint8Array(cols * rows);

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let sum = 0;
      let count = 0;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = col + dx;
          const y = row + dy;
          if (x < 0 || y < 0 || x >= cols || y >= rows) continue;

          sum += scores[y * cols + x];
          count++;
        }
      }

      values[row * cols + col] = Math.round(Math.min(1, sum / count / FULL) * 255);
    }
  }

  return {
    measures: [
      {
        id: 'localOutliers',
        value: scores.filter((score) => score > OUTLIER).length / known.length,
      },
    ],
    heatmap: { cols, rows, values },
  };
}
