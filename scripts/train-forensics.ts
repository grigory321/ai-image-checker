import { readFileSync, writeFileSync } from 'node:fs';
import { fuse } from '../src/core/forensics';
import type { Feature, Model } from '../src/core/forensics/model';
import { MEASURES, type Measure, type MeasureId } from '../src/core/forensics/types';

interface Row {
  path: string;
  label: 0 | 1;
  source: string;
  kind: 'orig' | 'web1' | 'web2';
  size: [number, number];
  ok: boolean;
  values: Partial<Record<MeasureId, number>>;
}

const TRACES: MeasureId[] = ['aberration'];
const EXCLUDED: MeasureId[] = [...TRACES, 'cfaTrace', 'mirrorStrength', 'mirrorShift'];
const KNOTS = 11;
const HOLDOUT = 0.3;
const RIDGE = 0.01;
const RATE = 0.5;
const ROUNDS = 4000;
const MARGIN = 0.01;

const inputs = process.argv.slice(2);
if (inputs.length === 0) {
  console.error('usage: npx vite-node scripts/train-forensics.ts <measurements.jsonl ...>');
  process.exit(1);
}

const rows = inputs
  .flatMap((path) => readFileSync(path, 'utf8').split('\n'))
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Row)
  .filter((row) => row.ok);

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);

  return (h >>> 0) / 2 ** 32;
}

const quantile = (sorted: number[], q: number): number =>
  sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

const web = rows.filter((row) => row.kind !== 'orig');
const training = web.filter((row) => hash(row.path) >= HOLDOUT);
const holdout = web.filter((row) => hash(row.path) < HOLDOUT);
const ids = (Object.keys(MEASURES) as MeasureId[]).filter((id) => !EXCLUDED.includes(id));

const features: Partial<Record<MeasureId, Feature>> = {};
for (const id of ids) {
  const values = training.flatMap((row) => row.values[id] ?? []).sort((a, b) => a - b);
  if (values.length < training.length / 4) continue;

  const knots = Array.from({ length: KNOTS }, (_, i) =>
    Number(quantile(values, i / (KNOTS - 1)).toPrecision(4)),
  );
  features[id] = { knots, weight: 0 };
}

const model: Model = {
  bias: 0,
  synthetic: 1,
  camera: 0,
  traces: {},
  holdout: {
    photos: 0,
    photoHits: 0,
    photoErrors: 0,
    synthetic: 0,
    syntheticHits: 0,
    syntheticErrors: 0,
  },
  features,
};

const measuresOf = (row: Row): Measure[] =>
  (Object.entries(row.values) as [MeasureId, number][]).map(([id, value]) => ({ id, value }));

const report = (row: Row) =>
  fuse({ width: row.size[0], height: row.size[1], measures: measuresOf(row), segments: [] }, model);

const used = Object.keys(features) as MeasureId[];
const share = training.filter((row) => row.label === 1).length / training.length;

for (let round = 0; round < ROUNDS; round++) {
  const gradient = Object.fromEntries(used.map((id) => [id, 0])) as Record<MeasureId, number>;
  let bias = 0;

  for (const row of training) {
    const result = report(row);
    const weight = row.label === 1 ? 0.5 / share : 0.5 / (1 - share);
    const error = (result.probability - row.label) * weight;

    bias += error;
    for (const reading of result.readings) {
      const feature = features[reading.id];
      if (feature && feature.weight !== 0)
        gradient[reading.id] += (error * reading.lean) / feature.weight;
    }
  }

  model.bias -= (RATE * bias) / training.length;
  for (const id of used) {
    const feature = features[id]!;
    feature.weight -= RATE * (gradient[id] / training.length + RIDGE * feature.weight);
  }

  if (round === 0) for (const id of used) features[id]!.weight = 1e-3;
}

const scores = (set: Row[], label: number): number[] =>
  set
    .filter((row) => row.label === label)
    .map((row) => report(row).probability)
    .sort((a, b) => a - b);

model.synthetic = Math.min(0.99, quantile(scores(training, 0), 1 - MARGIN) + 0.02);
model.camera = Math.max(0.01, quantile(scores(training, 1), MARGIN) - 0.02);

const originals = rows.filter((row) => row.kind === 'orig');
for (const id of TRACES) {
  const generated = rows
    .flatMap((row) => (row.label === 1 ? (row.values[id] ?? []) : []))
    .sort((a, b) => a - b);
  const photos = originals
    .flatMap((row) => (row.label === 0 ? (row.values[id] ?? []) : []))
    .sort((a, b) => a - b);
  const threshold = Number((quantile(generated, 0.998) * 1.05).toPrecision(3));

  model.traces[id] = threshold;
  console.log(
    `${id}: threshold ${threshold}, original photos above ${photos.filter((v) => v >= threshold).length}/${photos.length},`,
    `generated above ${generated.filter((v) => v >= threshold).length}/${generated.length}`,
  );
}

const tally = new Map<string, { n: number; synthetic: number; camera: number }>();
for (const row of holdout) {
  const state = report(row).state;
  const entry = tally.get(row.source) ?? { n: 0, synthetic: 0, camera: 0 };

  entry.n++;
  if (state === 'synthetic') entry.synthetic++;
  if (state === 'camera') entry.camera++;
  tally.set(row.source, entry);
}

for (const [source, entry] of [...tally].sort()) {
  console.log(
    `${source.padEnd(12)} n=${entry.n} synthetic=${entry.synthetic} camera=${entry.camera}`,
  );
}

const photos = tally.get('photo') ?? { n: 0, synthetic: 0, camera: 0 };
const generated = [...tally].filter(([source]) => source !== 'photo').map(([, entry]) => entry);
model.holdout = {
  photos: photos.n,
  photoHits: photos.camera,
  photoErrors: photos.synthetic,
  synthetic: generated.reduce((sum, entry) => sum + entry.n, 0),
  syntheticHits: generated.reduce((sum, entry) => sum + entry.synthetic, 0),
  syntheticErrors: generated.reduce((sum, entry) => sum + entry.camera, 0),
};

const ranked = holdout
  .map((row) => [report(row).probability, row.label] as const)
  .sort((a, b) => a[0] - b[0]);
let below = 0;
let pairs = 0;
for (const [, label] of ranked) {
  if (label === 0) below++;
  else pairs += below;
}
const positives = ranked.filter(([, label]) => label === 1).length;

console.log(
  `holdout AUC ${(pairs / (positives * (ranked.length - positives))).toFixed(3)}`,
  model.holdout,
);
console.log(used.map((id) => `${id}=${features[id]!.weight.toFixed(2)}`).join(' '));

for (const id of used) features[id]!.weight = Number(features[id]!.weight.toFixed(3));
model.bias = Number(model.bias.toFixed(3));
model.synthetic = Number(model.synthetic.toFixed(3));
model.camera = Number(model.camera.toFixed(3));

writeFileSync(
  new URL('../src/core/forensics/model.ts', import.meta.url),
  `import type { MeasureId } from './types';

export interface Feature {
  knots: number[];
  weight: number;
}

export interface Model {
  bias: number;
  synthetic: number;
  camera: number;
  traces: Partial<Record<MeasureId, number>>;
  holdout: {
    photos: number;
    photoHits: number;
    photoErrors: number;
    synthetic: number;
    syntheticHits: number;
    syntheticErrors: number;
  };
  features: Partial<Record<MeasureId, Feature>>;
}

export const MODEL: Model = ${JSON.stringify(model, null, 2)};
`,
);
