import { readFileSync, writeFileSync } from 'node:fs';
import { fuse } from '../src/core/forensics';
import { probe } from '../src/core/forensics/learned';
import type { Feature, Model, Probe } from '../src/core/forensics/model';
import { MEASURES, type Measure, type MeasureId } from '../src/core/forensics/types';

interface Row {
  path: string;
  label: 0 | 1;
  source: string;
  kind: 'orig' | 'web1' | 'web2';
  size: [number, number];
  ok: boolean;
  values: Partial<Record<MeasureId, number>>;
  embedding?: number[];
}

const TRACES: MeasureId[] = ['aberration'];
const LEARNT: MeasureId[] = [
  'rigidStability',
  'featureProbe',
  'autoencoderError',
  'autoencoderSimilarity',
];
const UNUSED: MeasureId[] = ['cfaTrace', 'mirrorStrength', 'mirrorShift', 'cornealMismatch'];
const KNOTS = 11;
const HOLDOUT = 0.3;
const FOLDS = 5;
const RIDGE = 0.01;
const RATE = 0.5;
const ROUNDS = 4000;
const PROBE_ROUNDS = 400;
const PROBE_RATE = 0.1;
const MARGIN = 0.01;

const inputs = process.argv.slice(2);
if (inputs.length === 0) {
  console.error('usage: npx vite-node scripts/train-forensics.ts <measurements.jsonl ...>');
  process.exit(1);
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);

  return (h >>> 0) / 2 ** 32;
}

const quantile = (sorted: number[], q: number): number =>
  sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

const unique = new Map<string, Row>();
for (const line of inputs
  .flatMap((path) => readFileSync(path, 'utf8').split('\n'))
  .filter(Boolean)) {
  const row = JSON.parse(line) as Row;
  const key = `${row.path}|${row.kind}`;

  if (row.ok && (row.embedding || !unique.has(key))) unique.set(key, row);
}

const rows = [...unique.values()];
const web = rows.filter((row) => row.kind !== 'orig');
const held = (row: Row): boolean => hash(row.path) < HOLDOUT;

function fitProbe(training: Row[]): Probe {
  const width = training[0].embedding!.length;
  const mean = Array.from(
    { length: width },
    (_, i) => training.reduce((sum, row) => sum + row.embedding![i], 0) / training.length,
  );
  const spread = mean.map(
    (m, i) =>
      Math.sqrt(
        training.reduce((sum, row) => sum + (row.embedding![i] - m) ** 2, 0) / training.length,
      ) + 1e-6,
  );
  const model: Probe = { bias: 0, weights: new Array(width).fill(0), mean, spread };
  const share = training.filter((row) => row.label === 1).length / training.length;

  for (let round = 0; round < PROBE_ROUNDS; round++) {
    const gradient = new Float64Array(width);
    let bias = 0;

    for (const row of training) {
      const error =
        (1 / (1 + Math.exp(-probe(row.embedding!, model))) - row.label) *
        (row.label === 1 ? 0.5 / share : 0.5 / (1 - share));

      bias += error;
      for (let i = 0; i < width; i++)
        gradient[i] += (error * (row.embedding![i] - mean[i])) / spread[i];
    }

    model.bias -= (PROBE_RATE * bias) / training.length;
    for (let i = 0; i < width; i++) {
      model.weights[i] -= PROBE_RATE * (gradient[i] / training.length + RIDGE * model.weights[i]);
    }
  }

  return model;
}

const measuresOf = (row: Row): Measure[] =>
  (Object.entries(row.values) as [MeasureId, number][]).map(([id, value]) => ({ id, value }));

const report = (row: Row, model: Model) =>
  fuse({ width: row.size[0], height: row.size[1], measures: measuresOf(row), segments: [] }, model);

function fitModel(ids: MeasureId[], training: Row[]): Model {
  const features: Partial<Record<MeasureId, Feature>> = {};

  for (const id of ids) {
    const values = training.flatMap((row) => row.values[id] ?? []).sort((a, b) => a - b);
    if (values.length < training.length / 4) continue;

    const knots = Array.from({ length: KNOTS }, (_, i) =>
      Number(quantile(values, i / (KNOTS - 1)).toPrecision(4)),
    );
    features[id] = { knots, weight: 1e-3 };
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
  const used = Object.keys(features) as MeasureId[];
  const share = training.filter((row) => row.label === 1).length / training.length;

  for (let round = 0; round < ROUNDS; round++) {
    const gradient = Object.fromEntries(used.map((id) => [id, 0])) as Record<MeasureId, number>;
    let bias = 0;

    for (const row of training) {
      const result = report(row, model);
      const error =
        (result.probability - row.label) * (row.label === 1 ? 0.5 / share : 0.5 / (1 - share));

      bias += error;
      for (const reading of result.readings) {
        const feature = features[reading.id];
        if (feature) gradient[reading.id] += (error * reading.lean) / feature.weight;
      }
    }

    model.bias -= (RATE * bias) / training.length;
    for (const id of used) {
      const feature = features[id]!;
      feature.weight -= RATE * (gradient[id] / training.length + RIDGE * feature.weight);
      if (feature.weight === 0) feature.weight = 1e-6;
    }
  }

  const scores = (label: number): number[] =>
    training
      .filter((row) => row.label === label)
      .map((row) => report(row, model).probability)
      .sort((a, b) => a - b);

  model.synthetic = Number(Math.min(0.99, quantile(scores(0), 1 - MARGIN) + 0.02).toFixed(3));
  model.camera = Number(Math.max(0.01, quantile(scores(1), MARGIN) - 0.02).toFixed(3));
  model.bias = Number(model.bias.toFixed(3));
  for (const id of used) features[id]!.weight = Number(features[id]!.weight.toFixed(3));

  return model;
}

function auc(scored: (readonly [number, number])[]): number {
  const ranked = [...scored].sort((a, b) => a[0] - b[0]);
  const positives = ranked.filter(([, label]) => label === 1).length;
  let below = 0;
  let pairs = 0;

  for (const [, label] of ranked) {
    if (label === 0) below++;
    else pairs += below;
  }

  return pairs / (positives * (ranked.length - positives));
}

function evaluate(name: string, model: Model, holdout: Row[]): void {
  const tally = new Map<string, { n: number; synthetic: number; camera: number }>();

  for (const row of holdout) {
    const state = report(row, model).state;
    const entry = tally.get(row.source) ?? { n: 0, synthetic: 0, camera: 0 };

    entry.n++;
    if (state === 'synthetic') entry.synthetic++;
    if (state === 'camera') entry.camera++;
    tally.set(row.source, entry);
  }

  const sum = (label: number, key: 'n' | 'synthetic' | 'camera'): number =>
    holdout
      .filter((row) => row.label === label)
      .reduce((seen, row) => seen.add(row.source), new Set<string>())
      .values()
      .reduce((total, source) => total + tally.get(source)![key], 0);

  model.holdout = {
    photos: sum(0, 'n'),
    photoHits: sum(0, 'camera'),
    photoErrors: sum(0, 'synthetic'),
    synthetic: sum(1, 'n'),
    syntheticHits: sum(1, 'synthetic'),
    syntheticErrors: sum(1, 'camera'),
  };

  console.log(
    `\n${name}: holdout AUC ${auc(holdout.map((row) => [report(row, model).probability, row.label])).toFixed(3)}`,
  );
  console.log(JSON.stringify(model.holdout));
  console.log(
    [...tally]
      .sort()
      .map(([source, e]) => `${source}:${e.synthetic}/${e.camera}/${e.n}`)
      .join(' '),
  );
  console.log(
    (Object.entries(model.features) as [MeasureId, Feature][])
      .map(([id, feature]) => `${id}=${feature.weight}`)
      .join(' '),
  );
}

const classical = (Object.keys(MEASURES) as MeasureId[]).filter(
  (id) => ![...TRACES, ...LEARNT, ...UNUSED].includes(id),
);
const base = fitModel(
  classical,
  web.filter((row) => !held(row)),
);

for (const id of TRACES) {
  const generated = rows
    .flatMap((row) => (row.label === 1 ? (row.values[id] ?? []) : []))
    .sort((a, b) => a - b);
  const photos = rows
    .flatMap((row) => (row.label === 0 && row.kind === 'orig' ? (row.values[id] ?? []) : []))
    .sort((a, b) => a - b);
  const threshold = Number((quantile(generated, 0.998) * 1.05).toPrecision(3));

  base.traces[id] = threshold;
  console.log(
    `${id}: threshold ${threshold}, original photos above ${photos.filter((v) => v >= threshold).length}/${photos.length},`,
    `generated above ${generated.filter((v) => v >= threshold).length}/${generated.length}`,
  );
}

evaluate('classical', base, web.filter(held));

const embedded = web.filter((row) => row.embedding);
const training = embedded.filter((row) => !held(row));
const holdout = embedded.filter(held);
const fold = (row: Row): number => Math.floor(hash(`${row.path}#fold`) * FOLDS);

for (let k = 0; k < FOLDS; k++) {
  const partial = fitProbe(training.filter((row) => fold(row) !== k));

  for (const row of training.filter((item) => fold(item) === k)) {
    row.values.featureProbe = probe(row.embedding!, partial);
  }
}

const finalProbe = fitProbe(training);
for (const row of holdout) row.values.featureProbe = probe(row.embedding!, finalProbe);

console.log(
  `\nprobe: holdout AUC ${auc(holdout.map((row) => [row.values.featureProbe!, row.label])).toFixed(3)}`,
);
for (const source of new Set(embedded.map((row) => row.source))) {
  const others = fitProbe(training.filter((row) => row.source !== source));
  const label = embedded.find((row) => row.source === source)!.label;
  const test = [
    ...embedded.filter((row) => row.source === source),
    ...holdout.filter((row) => row.label !== label),
  ];

  console.log(
    `  without ${source}: AUC ${auc(test.map((row) => [probe(row.embedding!, others), row.label])).toFixed(3)}`,
  );
}

for (const id of ['rigidStability', 'autoencoderError', 'autoencoderSimilarity'] as const) {
  const value = auc(
    holdout.flatMap((row) =>
      row.values[id] === undefined ? [] : [[row.values[id], row.label] as const],
    ),
  );
  console.log(`${id}: holdout AUC ${Math.max(value, 1 - value).toFixed(3)}`);
}

const full = fitModel([...classical, ...LEARNT], training);
full.traces = base.traces;
evaluate('with trained models', full, holdout);

const rounded = (values: number[]): number[] => values.map((value) => Number(value.toFixed(4)));
const learned = {
  model: full,
  probe: {
    bias: Number(finalProbe.bias.toFixed(4)),
    weights: rounded(finalProbe.weights),
    mean: rounded(finalProbe.mean),
    spread: rounded(finalProbe.spread),
  },
};

const template = readFileSync(new URL('../src/core/forensics/model.ts', import.meta.url), 'utf8');
const declarations = template.slice(0, template.indexOf('export const MODEL'));

writeFileSync(
  new URL('../src/core/forensics/model.ts', import.meta.url),
  `${declarations}export const MODEL: Model = ${JSON.stringify(base, null, 2)};

export const LEARNED: Learned = ${JSON.stringify(learned)};
`,
);
