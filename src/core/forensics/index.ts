import type { Pixels } from '../types';
import { frequency } from './frequency';
import { geometry } from './geometry';
import { prepare } from './image';
import { light } from './light';
import { local } from './local';
import { MODEL, type Model } from './model';
import { reconstruction } from './reconstruction';
import { sensor } from './sensor';
import type { Doubt, ForensicReport, ForensicState, Measurements, Reading } from './types';

export * from './types';

const MIN_SIDE = 384;

export function measure(px: Pixels): Measurements {
  const frame = prepare(px);
  const lines = geometry(frame.sketch);
  const regions = local(frame.standard);

  return {
    width: px.width,
    height: px.height,
    measures: [
      ...frequency(frame.standard),
      ...sensor(frame),
      ...reconstruction(frame.standard),
      ...lines.measures,
      ...light(frame.sketch),
      ...regions.measures,
    ].filter((item) => Number.isFinite(item.value)),
    segments: lines.segments,
    heatmap: regions.heatmap,
  };
}

function position(value: number, knots: readonly number[]): number {
  const above = knots.findIndex((knot) => value < knot);
  if (above === 0) return -0.5;
  if (above < 0) return 0.5;

  const span = knots[above] - knots[above - 1];

  return (
    (above - 1 + (span > 0 ? (value - knots[above - 1]) / span : 0)) / (knots.length - 1) - 0.5
  );
}

export function fuse(measured: Measurements, model: Model = MODEL): ForensicReport {
  const { measures, ...rest } = measured;
  const readings: Reading[] = measures.map((item) => {
    const feature = model.features[item.id];

    return { ...item, lean: feature ? feature.weight * position(item.value, feature.knots) : 0 };
  });
  const logit = readings.reduce((sum, reading) => sum + reading.lean, model.bias);
  const probability = 1 / (1 + Math.exp(-logit));
  const cameraTraces = measures
    .filter((item) => item.value >= (model.traces[item.id] ?? Infinity))
    .map((item) => item.id);
  const has = (id: Reading['id']): boolean => readings.some((reading) => reading.id === id);
  const doubts: Doubt[] = [];

  if (Math.min(measured.width, measured.height) < MIN_SIDE || !has('spectrumSlope'))
    doubts.push('small');
  else if (!has('noiseLevel')) doubts.push('flat');

  let state: ForensicState = 'undetermined';

  if (doubts.length === 0) {
    if (probability >= model.synthetic) state = 'synthetic';
    else if (probability <= model.camera) state = 'camera';
    else doubts.push('mixed');
  }

  if (state === 'synthetic' && cameraTraces.length > 0) {
    state = 'undetermined';
    doubts.push('conflict');
  }

  return { ...rest, readings, state, probability, doubts, cameraTraces };
}

export const analyzeForensics = (px: Pixels): ForensicReport => fuse(measure(px));
