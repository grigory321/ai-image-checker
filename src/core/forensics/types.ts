export type Group =
  | 'geometry'
  | 'light'
  | 'frequency'
  | 'sensor'
  | 'reconstruction'
  | 'local'
  | 'statistics'
  | 'learned';

export type Unit = 'plain' | 'db' | 'degrees' | 'percent' | 'bits';

export const MEASURES = {
  spectrumSlope: { group: 'frequency', unit: 'plain' },
  spectrumTail: { group: 'frequency', unit: 'db' },
  spectrumPeak: { group: 'frequency', unit: 'db' },
  spectrumAnisotropy: { group: 'frequency', unit: 'db' },
  dctKurtosis: { group: 'frequency', unit: 'plain' },
  waveletKurtosis: { group: 'frequency', unit: 'plain' },
  waveletScale: { group: 'frequency', unit: 'plain' },
  waveletParent: { group: 'frequency', unit: 'plain' },
  autocorrPeak: { group: 'frequency', unit: 'plain' },
  gradientKurtosis: { group: 'frequency', unit: 'plain' },
  edgeSharpness: { group: 'frequency', unit: 'plain' },
  noiseLevel: { group: 'sensor', unit: 'plain' },
  noiseUniformity: { group: 'sensor', unit: 'plain' },
  noiseSlope: { group: 'sensor', unit: 'plain' },
  noiseKurtosis: { group: 'sensor', unit: 'plain' },
  noiseCorrelation: { group: 'sensor', unit: 'plain' },
  cfaTrace: { group: 'sensor', unit: 'percent' },
  aberration: { group: 'sensor', unit: 'plain' },
  codingCost: { group: 'reconstruction', unit: 'bits' },
  codingScale: { group: 'reconstruction', unit: 'bits' },
  resampleError: { group: 'reconstruction', unit: 'plain' },
  vanishingSupport: { group: 'geometry', unit: 'percent' },
  vanishingResidual: { group: 'geometry', unit: 'degrees' },
  perspectiveConflict: { group: 'geometry', unit: 'degrees' },
  cameraConsistency: { group: 'geometry', unit: 'plain' },
  mirrorStrength: { group: 'light', unit: 'percent' },
  mirrorShift: { group: 'light', unit: 'percent' },
  localOutliers: { group: 'local', unit: 'percent' },
  statisticsProbe: { group: 'statistics', unit: 'plain' },
  rigidStability: { group: 'learned', unit: 'plain' },
  featureProbe: { group: 'learned', unit: 'plain' },
  autoencoderError: { group: 'learned', unit: 'plain' },
  autoencoderSimilarity: { group: 'learned', unit: 'plain' },
  cornealMismatch: { group: 'light', unit: 'percent' },
} as const satisfies Record<string, { group: Group; unit: Unit }>;

export type MeasureId = keyof typeof MEASURES;

export interface Measure {
  id: MeasureId;
  value: number;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  family: number;
}

export interface Heatmap {
  cols: number;
  rows: number;
  values: Uint8Array;
}

export interface Measurements {
  width: number;
  height: number;
  measures: Measure[];
  segments: Segment[];
  heatmap?: Heatmap;
}

export interface Holdout {
  photos: number;
  photoHits: number;
  photoErrors: number;
  synthetic: number;
  syntheticHits: number;
  syntheticErrors: number;
}

export type ForensicState = 'synthetic' | 'camera' | 'undetermined';

export type Doubt = 'small' | 'flat' | 'mixed' | 'conflict';

export interface Reading extends Measure {
  lean: number;
}

export interface ForensicReport extends Omit<Measurements, 'measures'> {
  readings: Reading[];
  state: ForensicState;
  probability: number;
  doubts: Doubt[];
  cameraTraces: MeasureId[];
  holdout: Holdout;
}
