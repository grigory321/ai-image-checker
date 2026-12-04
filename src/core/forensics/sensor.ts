import { type Frame, type Plane, highpass, sobel } from './image';
import { heaviness, median, quantile, rankCorrelation, spread } from './stats';
import type { Measure } from './types';

const NOISE_BLOCK = 32;
const CFA_BLOCK = 64;
const CFA_MARGIN = 2;
const LENS_BLOCK = 96;
const MIN_BLOCKS = 24;
const FLAT_SHARE = 0.35;

interface Block {
  level: number;
  texture: number;
  noise: number;
  values: Float32Array;
}

function noiseBlocks(src: Plane): Block[] {
  const residual = highpass(src);
  const { gx, gy } = sobel(src);
  const blocks: Block[] = [];

  for (let by = 0; by + NOISE_BLOCK <= src.height; by += NOISE_BLOCK) {
    for (let bx = 0; bx + NOISE_BLOCK <= src.width; bx += NOISE_BLOCK) {
      const values = new Float32Array(NOISE_BLOCK * NOISE_BLOCK);
      let level = 0;
      let texture = 0;
      let energy = 0;

      for (let y = 0; y < NOISE_BLOCK; y++) {
        for (let x = 0; x < NOISE_BLOCK; x++) {
          const i = (by + y) * src.width + bx + x;
          values[y * NOISE_BLOCK + x] = residual.data[i];
          level += src.data[i];
          texture += Math.abs(gx.data[i]) + Math.abs(gy.data[i]);
          energy += residual.data[i] ** 2;
        }
      }

      blocks.push({
        level: level / values.length,
        texture: texture / values.length,
        noise: Math.sqrt(energy / values.length),
        values,
      });
    }
  }

  return blocks;
}

function noise(standard: Plane): Measure[] {
  const exposed = noiseBlocks(standard).filter((block) => block.level > 16 && block.level < 240);
  if (exposed.length < MIN_BLOCKS / FLAT_SHARE) return [];

  const limit = quantile(
    exposed.map((block) => block.texture),
    FLAT_SHARE,
  );
  const flat = exposed.filter((block) => block.texture <= limit);
  const levels = flat.map((block) => block.noise);
  const pooled = new Float32Array(flat.length * NOISE_BLOCK * NOISE_BLOCK);
  flat.forEach((block, index) => pooled.set(block.values, index * block.values.length));

  return [
    { id: 'noiseLevel', value: Math.log(median(levels) + 0.05) },
    { id: 'noiseUniformity', value: spread(levels) / (median(levels) + 0.05) },
    {
      id: 'noiseSlope',
      value: rankCorrelation(
        flat.map((block) => block.level),
        levels,
      ),
    },
    { id: 'noiseKurtosis', value: heaviness(pooled) },
  ];
}

function phaseEnergy(colour: Plane, bx: number, by: number): number[] {
  const { width, data } = colour;
  const energy = [1, 1, 1, 1];

  for (let y = by; y < by + CFA_BLOCK; y++) {
    for (let x = bx; x < bx + CFA_BLOCK; x++) {
      const i = y * width + x;
      const error = data[i] - (data[i - 1] + data[i + 1] + data[i - width] + data[i + width]) / 4;
      energy[(y & 1) * 2 + (x & 1)] += error * error;
    }
  }

  return energy;
}

function cfa(green: Plane): Measure[] {
  const votes: number[] = [];

  for (let by = 1; by + CFA_BLOCK < green.height; by += CFA_BLOCK) {
    for (let bx = 1; bx + CFA_BLOCK < green.width; bx += CFA_BLOCK) {
      const energy = phaseEnergy(green, bx, by);
      if (energy[0] + energy[1] + energy[2] + energy[3] < CFA_BLOCK) continue;

      const quincunx = Math.log((energy[0] * energy[3]) / (energy[1] * energy[2]));
      const rows = Math.log((energy[0] * energy[1]) / (energy[2] * energy[3]));
      const columns = Math.log((energy[0] * energy[2]) / (energy[1] * energy[3]));
      const clear = Math.abs(quincunx) > CFA_MARGIN * Math.max(Math.abs(rows), Math.abs(columns));

      votes.push(clear ? Math.sign(quincunx) : 0);
    }
  }

  if (votes.length < MIN_BLOCKS) return [];

  const lead = Math.max(
    votes.filter((vote) => vote > 0).length,
    votes.filter((vote) => vote < 0).length,
  );

  return [{ id: 'cfaTrace', value: lead / votes.length }];
}

function radialShift(
  frame: Frame,
  colour: Plane,
  bx: number,
  by: number,
  ux: number,
  uy: number,
): number | undefined {
  const { width } = frame;
  const green = frame.green.data;
  let gg = 0;
  let gc = 0;
  let gSum = 0;
  let cSum = 0;

  for (let y = by; y < by + LENS_BLOCK; y++) {
    for (let x = bx; x < bx + LENS_BLOCK; x++) {
      const i = y * width + x;
      gSum += green[i];
      cSum += colour.data[i];
      gg += green[i] * green[i];
      gc += green[i] * colour.data[i];
    }
  }

  const n = LENS_BLOCK * LENS_BLOCK;
  const variance = gg / n - (gSum / n) ** 2;
  if (variance < 25) return undefined;

  const gain = (gc / n - (gSum / n) * (cSum / n)) / variance;
  const offset = cSum / n - (gain * gSum) / n;
  let slope = 0;
  let change = 0;

  for (let y = by + 1; y < by + LENS_BLOCK - 1; y++) {
    for (let x = bx + 1; x < bx + LENS_BLOCK - 1; x++) {
      const i = y * width + x;
      const along =
        (ux * (green[i + 1] - green[i - 1]) + uy * (green[i + width] - green[i - width])) / 2;
      slope += along * along;
      change += along * ((colour.data[i] - offset) / (gain || 1) - green[i]);
    }
  }

  return slope > n ? -change / slope : undefined;
}

function aberration(frame: Frame): Measure[] {
  const { width, height } = frame;
  const reach = Math.hypot(width, height) / 2;
  let rr = 0;
  let rd = 0;
  const samples: [number, number][] = [];

  for (let by = 0; by + LENS_BLOCK <= height; by += LENS_BLOCK) {
    for (let bx = 0; bx + LENS_BLOCK <= width; bx += LENS_BLOCK) {
      const dx = bx + LENS_BLOCK / 2 - width / 2;
      const dy = by + LENS_BLOCK / 2 - height / 2;
      const radius = Math.hypot(dx, dy) / reach;
      if (radius < 0.35) continue;

      const red = radialShift(
        frame,
        frame.red,
        bx,
        by,
        dx / (radius * reach),
        dy / (radius * reach),
      );
      const blue = radialShift(
        frame,
        frame.blue,
        bx,
        by,
        dx / (radius * reach),
        dy / (radius * reach),
      );
      if (red === undefined || blue === undefined || Math.abs(red - blue) > 3) continue;

      samples.push([radius, red - blue]);
      rr += radius * radius;
      rd += radius * (red - blue);
    }
  }

  if (samples.length < MIN_BLOCKS) return [];

  const rate = rd / rr;
  const error = Math.sqrt(
    samples.reduce((sum, [radius, shift]) => sum + (shift - rate * radius) ** 2, 0) /
      (samples.length - 1) /
      rr,
  );

  return [{ id: 'aberration', value: Math.abs(rate) / (error + 1e-6) }];
}

export function sensor(frame: Frame): Measure[] {
  return [...noise(frame.standard), ...cfa(frame.green), ...aberration(frame)];
}
