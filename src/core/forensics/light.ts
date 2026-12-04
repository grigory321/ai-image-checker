import { type Plane, highpass } from './image';
import type { Measure } from './types';

const MIN_STRENGTH = 0.25;
const MAX_SHIFT = 6;
const BANDS = 3;
const NEAREST = 3;

function match(detail: Plane, axis: number, from: number, to: number, shift: number): number {
  const { width, data } = detail;
  let ab = 0;
  let aa = 0;
  let bb = 0;

  for (let k = from; k < to; k += 2) {
    const upper = ((axis >> 1) - k + (axis & 1)) * width;
    const lower = ((axis >> 1) + k) * width;

    for (let x = MAX_SHIFT; x < width - MAX_SHIFT; x++) {
      const a = data[upper + x];
      const b = data[lower + x + shift];
      ab += a * b;
      aa += a * a;
      bb += b * b;
    }
  }

  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

const reachOf = (axis: number, height: number): number =>
  Math.min(axis >> 1, height - 1 - (axis >> 1));

export function light(sketch: Plane): Measure[] {
  const detail = highpass(sketch);
  const { width, height } = detail;
  let axis = 0;
  let strength = 0;

  for (let candidate = Math.round(height * 0.6); candidate < height * 1.4; candidate++) {
    const score = match(detail, candidate, NEAREST, reachOf(candidate, height), 0);

    if (score > strength) {
      strength = score;
      axis = candidate;
    }
  }

  if (strength < MIN_STRENGTH) return [];

  const reach = reachOf(axis, height);
  let drift = 0;

  for (let band = 0; band < BANDS; band++) {
    const from = NEAREST + Math.floor((band * (reach - NEAREST)) / BANDS);
    const to = NEAREST + Math.floor(((band + 1) * (reach - NEAREST)) / BANDS);
    let best = 0;
    let bestScore = -1;

    for (let shift = -MAX_SHIFT; shift <= MAX_SHIFT; shift++) {
      const score = match(detail, axis, from, to, shift);

      if (score > bestScore) {
        bestScore = score;
        best = shift;
      }
    }

    drift += best * best;
  }

  return [
    { id: 'mirrorStrength', value: strength },
    { id: 'mirrorShift', value: Math.sqrt(drift / BANDS) / width },
  ];
}
