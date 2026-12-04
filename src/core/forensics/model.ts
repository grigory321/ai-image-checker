import type { MeasureId } from './types';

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

export const MODEL: Model = {
  bias: 0.019,
  synthetic: 0.825,
  camera: 0.191,
  traces: {
    aberration: 10.8,
  },
  holdout: {
    photos: 170,
    photoHits: 4,
    photoErrors: 0,
    synthetic: 320,
    syntheticHits: 12,
    syntheticErrors: 2,
  },
  features: {
    spectrumSlope: {
      knots: [
        -5.214, -3.603, -3.278, -3.086, -2.887, -2.727, -2.582, -2.397, -2.223, -1.998, -0.5068,
      ],
      weight: 0.195,
    },
    spectrumTail: {
      knots: [-11.86, -5.346, -4.4, -3.65, -3.046, -2.574, -2.103, -1.55, -0.879, 0.00843, 4.228],
      weight: -0.324,
    },
    spectrumPeak: {
      knots: [4.142, 7.117, 8.015, 8.618, 9.37, 9.914, 10.73, 11.69, 12.98, 14.74, 21.65],
      weight: -0.283,
    },
    spectrumAnisotropy: {
      knots: [-5.389, -1.038, -0.04874, 0.5904, 1.098, 1.662, 2.165, 2.894, 3.748, 4.946, 11.78],
      weight: -0.81,
    },
    dctKurtosis: {
      knots: [0.4564, 1.984, 2.322, 2.5, 2.703, 2.851, 3.02, 3.213, 3.41, 3.771, 6.782],
      weight: 0.321,
    },
    waveletKurtosis: {
      knots: [0.634, 2.185, 2.677, 2.997, 3.263, 3.533, 3.755, 3.999, 4.381, 4.845, 7.526],
      weight: 0.404,
    },
    waveletScale: {
      knots: [
        -3.856, -2.844, -2.632, -2.453, -2.317, -2.183, -2.043, -1.922, -1.756, -1.465, -0.2673,
      ],
      weight: 0.822,
    },
    waveletParent: {
      knots: [
        0.2472, 0.5596, 0.6099, 0.6329, 0.6588, 0.6784, 0.6962, 0.7173, 0.7441, 0.775, 0.8571,
      ],
      weight: 0.54,
    },
    autocorrPeak: {
      knots: [
        0.01079, 0.04397, 0.06406, 0.09057, 0.1078, 0.1361, 0.171, 0.213, 0.2773, 0.3697, 0.8624,
      ],
      weight: 0.278,
    },
    gradientKurtosis: {
      knots: [0.6665, 2.154, 2.555, 2.8, 2.998, 3.214, 3.414, 3.591, 3.824, 4.294, 7.605],
      weight: 0.394,
    },
    edgeSharpness: {
      knots: [
        -0.06228, 0.3449, 0.4266, 0.4754, 0.5222, 0.5611, 0.5988, 0.6399, 0.6933, 0.7754, 1.351,
      ],
      weight: 0.356,
    },
    noiseLevel: {
      knots: [
        -2.996, -1.253, -1.018, -0.7956, -0.5339, -0.2514, 0.07343, 0.4811, 0.952, 1.429, 3.029,
      ],
      weight: -0.027,
    },
    noiseUniformity: {
      knots: [0, 0.1163, 0.1567, 0.2075, 0.2613, 0.3104, 0.3945, 0.4624, 0.5497, 0.7726, 1.333],
      weight: 0.628,
    },
    noiseSlope: {
      knots: [
        -0.9293, -0.5358, -0.3718, -0.2586, -0.1607, -0.04782, 0.07247, 0.1781, 0.3119, 0.482,
        0.884,
      ],
      weight: 0.06,
    },
    noiseKurtosis: {
      knots: [0, 1.399, 2, 2.543, 2.99, 3.421, 3.762, 4.204, 4.7, 5.497, 9.054],
      weight: 0.542,
    },
    noiseCorrelation: {
      knots: [
        -0.1937, 0.08468, 0.1394, 0.1788, 0.2148, 0.2485, 0.28, 0.3169, 0.361, 0.4076, 0.6158,
      ],
      weight: -0.324,
    },
    codingCost: {
      knots: [0.1986, 2.101, 2.676, 2.986, 3.267, 3.55, 3.861, 4.215, 4.527, 5.056, 6.71],
      weight: -0.466,
    },
    codingScale: {
      knots: [
        -1.147, -0.7556, -0.6689, -0.6078, -0.5428, -0.4806, -0.4273, -0.3574, -0.2828, -0.1628,
        1.001,
      ],
      weight: 0.628,
    },
    resampleError: {
      knots: [
        -2.637, -1.912, -1.776, -1.704, -1.649, -1.619, -1.584, -1.551, -1.525, -1.49, -1.296,
      ],
      weight: 0.263,
    },
    vanishingSupport: {
      knots: [0, 0.3013, 0.4087, 0.4807, 0.5431, 0.6034, 0.6926, 0.759, 0.8412, 0.9155, 1],
      weight: -0.452,
    },
    vanishingResidual: {
      knots: [0.01505, 0.3907, 0.5441, 0.6817, 0.779, 0.8603, 0.9314, 1.006, 1.092, 1.221, 14.95],
      weight: -0.249,
    },
    perspectiveConflict: {
      knots: [0.01203, 0.584, 1.096, 1.801, 2.889, 4.116, 6.326, 11.61, 19.79, 38.08, 88.39],
      weight: -0.064,
    },
    cameraConsistency: {
      knots: [0.02336, 1.946, 3, 3, 3, 3, 3, 3, 3, 3, 3],
      weight: 0.578,
    },
    localOutliers: {
      knots: [0, 0, 0, 0, 0, 0.001, 0.0016, 0.00283, 0.00471, 0.00907, 0.1087],
      weight: 0.199,
    },
  },
};
