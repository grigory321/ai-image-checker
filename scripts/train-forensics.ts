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

type Score = Pick<Row, 'path' | 'kind'> & Row['values'];

const TRACES: MeasureId[] = ['aberration'];
const LEARNT: MeasureId[] = [
  'rigidStability',
  'featureProbe',
  'autoencoderError',
  'autoencoderSimilarity',
];
const SCORED: MeasureId[] = ['statisticsProbe', 'featureProbe'];
const UNUSED: MeasureId[] = ['cfaTrace', 'mirrorStrength', 'mirrorShift', 'cornealMismatch'];
const KNOTS = 11;
const HOLDOUT = 0.3;
const RIDGE = 0.01;
const RATE = 0.5;
const ROUNDS = 4000;
const MARGIN = 0.01;

const inputs = process.argv.slice(2);
if (inputs.length === 0) {
  console.error(
    'usage: npx vite-node scripts/train-forensics.ts <measurements.jsonl ...> [scores.jsonl]',
  );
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
const scores = new Map<string, Row['values']>();
const keyOf = (row: Row | Score): string => `${row.path}|${row.kind}`;

for (const line of inputs
  .flatMap((path) => readFileSync(path, 'utf8').split('\n'))
  .filter(Boolean)) {
  const row = JSON.parse(line) as Row | Score;

  if (!('values' in row)) scores.set(keyOf(row), { ...scores.get(keyOf(row)), ...row });
  else if (row.ok && (LEARNT[0] in row.values || !unique.has(keyOf(row)))) {
    unique.set(keyOf(row), row);
  }
}

for (const row of unique.values()) {
  for (const id of SCORED) {
    const value = scores.get(keyOf(row))?.[id];

    delete row.values[id];
    if (value !== undefined) row.values[id] = value;
  }
}

const rows = [...unique.values()];
const web = rows.filter((row) => row.kind !== 'orig' && row.values.statisticsProbe !== undefined);
const held = (row: Row): boolean => hash(row.path) < HOLDOUT;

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

const scored = web.filter((row) => row.values.featureProbe !== undefined);
const training = scored.filter((row) => !held(row));
const holdout = scored.filter(held);

console.log();
for (const id of LEARNT) {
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

const template = readFileSync(new URL('../src/core/forensics/model.ts', import.meta.url), 'utf8');
const declarations = template.slice(0, template.indexOf('export const MODEL'));

writeFileSync(
  new URL('../src/core/forensics/model.ts', import.meta.url),
  `${declarations}export const MODEL: Model = ${JSON.stringify(base, null, 2)};

export const LEARNED: Model = ${JSON.stringify(full)};
`,
);
