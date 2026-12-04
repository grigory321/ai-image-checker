import { mulberry32 } from '../phasetest';
import { type Frame, type Plane, STANDARD_SIDE, fit } from './image';
import { LEARNED, type Probe } from './model';
import type { Measure } from './types';

export type ModelName = 'dinov2' | 'taesd' | 'yunet';

export type Infer = (
  model: ModelName,
  data: Float32Array,
  dims: number[],
) => Promise<Float32Array[]>;

type Colour = [Plane, Plane, Plane];

const PATCH = 224;
const WIDTH = 384;
const CENTRES = [0.5, 0.27, 0.73];
const NOISE = 4;
const MEAN = [0.485, 0.456, 0.406];
const SCALE = [0.229, 0.224, 0.225];
const ROUND_TRIP = 256;
const FACE_INPUT = 640;
const FACE_SCORE = 0.8;
const STRIDES = [8, 16, 32];
const MIN_EYE_GAP = 48;
const EYE_RADIUS = 0.18;
const HIGHLIGHT = 200;

function crop(colour: Colour, centre: number): Float32Array {
  const { width, height } = colour[0];
  const place = (size: number): number =>
    Math.min(size - ROUND_TRIP, Math.max(0, Math.round(centre * size - ROUND_TRIP / 2)));
  const left = place(width);
  const top = place(height);
  const out = new Float32Array(3 * ROUND_TRIP * ROUND_TRIP);

  for (let channel = 0; channel < 3; channel++) {
    for (let y = 0; y < ROUND_TRIP; y++) {
      for (let x = 0; x < ROUND_TRIP; x++) {
        out[(channel * ROUND_TRIP + y) * ROUND_TRIP + x] =
          colour[channel].data[(top + y) * width + left + x] / 255;
      }
    }
  }

  return out;
}

function inner(image: Float32Array, noise?: () => number): Float32Array {
  const margin = (ROUND_TRIP - PATCH) / 2;
  const out = new Float32Array(3 * PATCH * PATCH);

  for (let channel = 0; channel < 3; channel++) {
    for (let y = 0; y < PATCH; y++) {
      for (let x = 0; x < PATCH; x++) {
        const value = image[(channel * ROUND_TRIP + y + margin) * ROUND_TRIP + x + margin];
        const clipped = Math.min(1, Math.max(0, value + (noise ? noise() : 0)));

        out[(channel * PATCH + y) * PATCH + x] = (clipped - MEAN[channel]) / SCALE[channel];
      }
    }
  }

  return out;
}

function gaussian(seed: number): () => number {
  const random = mulberry32(seed);

  return () =>
    (NOISE / 255) * Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
}

function cosine(a: Float32Array, b: Float32Array, from = 0, to = a.length): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;

  for (let i = from; i < to; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }

  return ab / (Math.sqrt(aa * bb) + 1e-9);
}

const tokens = async (input: Float32Array, infer: Infer): Promise<Float32Array> =>
  (await infer('dinov2', input, [1, 3, PATCH, PATCH]))[0];

function squaredError(a: Float32Array, b: Float32Array): number {
  let sum = 0;

  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;

  return sum / a.length;
}

function tokenSimilarity(a: Float32Array, b: Float32Array): number {
  const count = a.length / WIDTH - 1;
  let sum = 0;

  for (let token = 1; token <= count; token++)
    sum += cosine(a, b, token * WIDTH, (token + 1) * WIDTH);

  return sum / count;
}

export interface Learnt {
  measures: Measure[];
  embedding?: Float32Array;
}

async function views(colour: Colour, infer: Infer): Promise<Learnt> {
  if (Math.min(colour[0].width, colour[0].height) < PATCH * 2) return { measures: [] };

  const average = new Float32Array(WIDTH);
  let stability = 0;
  let error = 0;
  let similarity = 0;

  for (const [index, centre] of CENTRES.entries()) {
    const image = crop(colour, centre);
    const [rebuilt] = await infer('taesd', image, [1, 3, ROUND_TRIP, ROUND_TRIP]);
    const clean = await tokens(inner(image), infer);
    const noisy = await tokens(inner(image, gaussian(index + 1)), infer);
    const after = await tokens(inner(rebuilt), infer);

    stability += tokenSimilarity(clean, noisy) / CENTRES.length;
    error += Math.log(squaredError(image, rebuilt) + 1e-8) / CENTRES.length;
    similarity += cosine(clean, after, 0, WIDTH) / CENTRES.length;
    for (let i = 0; i < WIDTH; i++) average[i] += clean[i];
  }

  const norm = Math.sqrt(average.reduce((sum, value) => sum + value * value, 0)) || 1;
  const embedding = average.map((value) => value / norm);
  const measures: Measure[] = [
    { id: 'rigidStability', value: stability },
    { id: 'autoencoderError', value: error },
    { id: 'autoencoderSimilarity', value: similarity },
  ];

  if (LEARNED.probe.weights.length === WIDTH) {
    measures.push({ id: 'featureProbe', value: probe(embedding, LEARNED.probe) });
  }

  return { measures, embedding };
}

export function probe(embedding: ArrayLike<number>, model: Probe): number {
  return model.weights.reduce(
    (sum, weight, i) => sum + (weight * (embedding[i] - model.mean[i])) / model.spread[i],
    model.bias,
  );
}

interface Face {
  score: number;
  eyes: [number, number][];
}

async function face(frame: Frame, infer: Infer): Promise<Face | undefined> {
  const planes = [frame.blue, frame.green, frame.red].map((channel) => fit(channel, FACE_INPUT));
  const { width, height } = planes[0];
  const input = new Float32Array(3 * FACE_INPUT * FACE_INPUT);

  planes.forEach((channel, index) => {
    for (let y = 0; y < height; y++) {
      input.set(
        channel.data.subarray(y * width, (y + 1) * width),
        (index * FACE_INPUT + y) * FACE_INPUT,
      );
    }
  });

  const outputs = await infer('yunet', input, [1, 3, FACE_INPUT, FACE_INPUT]);
  const scale = frame.width / width;
  let best: Face | undefined;

  STRIDES.forEach((stride, level) => {
    const columns = FACE_INPUT / stride;
    const classes = outputs[level];
    const objects = outputs[level + 3];
    const points = outputs[level + 9];

    for (let i = 0; i < classes.length; i++) {
      const score = Math.sqrt(
        Math.min(1, Math.max(0, classes[i])) * Math.min(1, Math.max(0, objects[i])),
      );
      if (score < FACE_SCORE || (best && score <= best.score)) continue;

      const eye = (k: number): [number, number] => [
        (points[i * 10 + 2 * k] + (i % columns)) * stride * scale,
        (points[i * 10 + 2 * k + 1] + Math.floor(i / columns)) * stride * scale,
      ];

      best = { score, eyes: [eye(0), eye(1)] };
    }
  });

  return best;
}

function highlight(
  green: Plane,
  [cx, cy]: [number, number],
  radius: number,
): [number, number] | undefined {
  let peak = 0;
  const inside: number[] = [];

  for (
    let y = Math.max(0, Math.floor(cy - radius));
    y <= Math.min(green.height - 1, cy + radius);
    y++
  ) {
    for (
      let x = Math.max(0, Math.floor(cx - radius));
      x <= Math.min(green.width - 1, cx + radius);
      x++
    ) {
      if (Math.hypot(x - cx, y - cy) > radius) continue;

      inside.push(y * green.width + x);
      peak = Math.max(peak, green.data[y * green.width + x]);
    }
  }

  if (peak < HIGHLIGHT) return undefined;

  const bright = inside.filter((i) => green.data[i] >= Math.max(HIGHLIGHT, peak - 20));
  if (bright.length < 2 || bright.length > inside.length / 4) return undefined;

  return [
    bright.reduce((sum, i) => sum + (i % green.width), 0) / bright.length - cx,
    bright.reduce((sum, i) => sum + Math.floor(i / green.width), 0) / bright.length - cy,
  ];
}

async function cornea(frame: Frame, infer: Infer): Promise<Measure[]> {
  const found = await face(frame, infer);
  if (!found) return [];

  const [first, second] = found.eyes;
  const gap = Math.hypot(first[0] - second[0], first[1] - second[1]);
  if (gap < MIN_EYE_GAP) return [];

  const a = highlight(frame.green, first, gap * EYE_RADIUS);
  const b = highlight(frame.green, second, gap * EYE_RADIUS);

  return a && b
    ? [{ id: 'cornealMismatch', value: Math.hypot(a[0] - b[0], a[1] - b[1]) / gap }]
    : [];
}

export async function learned(frame: Frame, infer: Infer): Promise<Learnt> {
  const colour: Colour = [
    fit(frame.red, STANDARD_SIDE),
    fit(frame.green, STANDARD_SIDE),
    fit(frame.blue, STANDARD_SIDE),
  ];
  const seen = await views(colour, infer);

  return { ...seen, measures: [...seen.measures, ...(await cornea(frame, infer))] };
}
