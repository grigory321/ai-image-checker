import { describe, expect, it } from 'vitest';
import { fuse, measure } from '../src/core/forensics';
import { frequency } from '../src/core/forensics/frequency';
import { geometry } from '../src/core/forensics/geometry';
import {
  type Frame,
  type Plane,
  blur,
  dct8,
  jpegRoundTrip,
  plane,
  prepare,
} from '../src/core/forensics/image';
import { type Infer, embed, learned } from '../src/core/forensics/learned';
import { classify, statistics } from '../src/core/forensics/statistics';
import { light } from '../src/core/forensics/light';
import { local } from '../src/core/forensics/local';
import type { Model } from '../src/core/forensics/model';
import type { Measure, MeasureId } from '../src/core/forensics/types';
import { mulberry32 } from '../src/core/phasetest';
import type { Pixels } from '../src/core/types';

const SIZE = 512;

function noisePlane(seed: number, amplitude = 40, size = SIZE): Plane {
  const random = mulberry32(seed);
  const out = plane(size, size);

  for (let i = 0; i < out.data.length; i++) out.data[i] = 128 + (random() - 0.5) * 2 * amplitude;

  return out;
}

function toPixels(red: Plane, green = red, blue = red): Pixels {
  const data = new Uint8ClampedArray(red.width * red.height * 4);

  for (let i = 0; i < red.data.length; i++) {
    data[i * 4] = red.data[i];
    data[i * 4 + 1] = green.data[i];
    data[i * 4 + 2] = blue.data[i];
    data[i * 4 + 3] = 255;
  }

  return { width: red.width, height: red.height, data };
}

const valueOf = (measures: Measure[], id: MeasureId): number | undefined =>
  measures.find((item) => item.id === id)?.value;

describe('画像の前処理', () => {
  it('DCT は逆変換で元に戻る', () => {
    const random = mulberry32(1);
    const block = Float32Array.from({ length: 64 }, () => random() * 255);
    const coeffs = new Float32Array(64);
    const back = new Float32Array(64);

    dct8(block, coeffs);
    dct8(coeffs, back, true);

    block.forEach((value, i) => expect(back[i]).toBeCloseTo(value, 2));
  });

  it('JPEG の量子化の往復は、なめらかな画像をほぼ保つ', () => {
    const smooth = blur(blur(blur(noisePlane(2))));
    const round = jpegRoundTrip(smooth, 90);
    let worst = 0;

    for (let i = 0; i < round.data.length; i++) {
      worst = Math.max(worst, Math.abs(round.data[i] - smooth.data[i]));
    }

    expect(worst).toBeLessThan(6);
  });
});

describe('周波数解析', () => {
  it('ぼかすほどスペクトルの傾きが急になる', () => {
    const sharp = valueOf(frequency(noisePlane(3)), 'spectrumSlope')!;
    const soft = valueOf(frequency(blur(blur(noisePlane(3)))), 'spectrumSlope')!;

    expect(Math.abs(sharp)).toBeLessThan(0.3);
    expect(soft).toBeLessThan(sharp - 1);
  });

  it('周期的な模様を、スペクトルと自己相関のピークとして拾う', () => {
    const plain = noisePlane(4, 10);
    const striped = noisePlane(4, 10);

    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        striped.data[y * SIZE + x] += 6 * Math.cos((2 * Math.PI * (3 * x + 5 * y)) / 22);
      }
    }

    const before = frequency(plain);
    const after = frequency(striped);

    expect(valueOf(after, 'spectrumPeak')!).toBeGreaterThan(valueOf(before, 'spectrumPeak')! + 8);
    expect(valueOf(after, 'autocorrPeak')!).toBeGreaterThan(valueOf(before, 'autocorrPeak')! + 0.1);
  });

  it('小さすぎる画像は対象外', () => {
    expect(frequency(noisePlane(5, 40, 128))).toEqual([]);
  });
});

describe('幾何学解析', () => {
  function converging(shift: number): Plane {
    const out = plane(640, 480);
    out.data.fill(200);

    const draw = (x1: number, y1: number, x2: number, y2: number): void => {
      const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2);

      for (let s = 0; s <= steps; s++) {
        const x = Math.round(x1 + ((x2 - x1) * s) / steps);
        const y = Math.round(y1 + ((y2 - y1) * s) / steps);

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (x + dx >= 0 && x + dx < 640 && y + dy >= 0 && y + dy < 480) {
              out.data[(y + dy) * 640 + x + dx] = 40;
            }
          }
        }
      }
    };

    for (let k = 0; k < 9; k++) {
      const target = k < 5 ? 320 : 320 + shift;
      draw(20 + k * 75, 470, 20 + k * 75 + (target - (20 + k * 75)) * 0.6, 470 - 300 * 0.6);
    }

    for (let k = 0; k < 6; k++) draw(30, 60 + k * 30, 610, 60 + k * 30);

    return out;
  }

  it('1 点に向かう線から消失点を求める', () => {
    const { measures, segments } = geometry(converging(0));

    expect(segments.length).toBeGreaterThanOrEqual(12);
    expect(valueOf(measures, 'vanishingSupport')!).toBeGreaterThan(0.8);
    expect(valueOf(measures, 'vanishingResidual')!).toBeLessThan(1);
    expect(new Set(segments.map((segment) => segment.family)).size).toBeGreaterThanOrEqual(2);
  });

  it('線が少ない画像は対象外', () => {
    expect(geometry(blur(noisePlane(6, 5))).measures).toEqual([]);
  });
});

describe('光源・反射解析', () => {
  it('上下に反射した画像を鏡像として拾い、横ずれは無いと測る', () => {
    const source = blur(noisePlane(7, 60, 480));
    const mirrored = plane(480, 480);

    for (let y = 0; y < 480; y++) {
      for (let x = 0; x < 480; x++) {
        mirrored.data[y * 480 + x] = source.data[(y < 240 ? y : 479 - y) * 480 + x];
      }
    }

    const measures = light(mirrored);

    expect(valueOf(measures, 'mirrorStrength')!).toBeGreaterThan(0.8);
    expect(valueOf(measures, 'mirrorShift')!).toBe(0);
  });

  it('反射の無い画像は対象外', () => {
    expect(light(blur(noisePlane(8, 60, 480)))).toEqual([]);
  });
});

describe('局所領域解析', () => {
  it('周囲と質感の違う領域がヒートマップに出る', () => {
    const base = noisePlane(9, 30);
    const soft = blur(blur(base));

    for (let y = 128; y < 256; y++) {
      for (let x = 128; x < 256; x++) base.data[y * SIZE + x] = soft.data[y * SIZE + x];
    }

    const { heatmap, measures } = local(base);
    const at = (col: number, row: number): number => heatmap!.values[row * heatmap!.cols + col];

    expect(at(5, 5)).toBeGreaterThan(200);
    expect(at(12, 12)).toBeLessThan(60);
    expect(valueOf(measures, 'localOutliers')!).toBeGreaterThan(0.02);
  });
});

describe('統合', () => {
  const model: Model = {
    bias: 0,
    synthetic: 0.8,
    camera: 0.2,
    traces: { aberration: 10 },
    holdout: {
      photos: 0,
      photoHits: 0,
      photoErrors: 0,
      synthetic: 0,
      syntheticHits: 0,
      syntheticErrors: 0,
    },
    features: { spectrumSlope: { knots: [-4, -3, -2, -1, 0], weight: 6 } },
  };
  const measured = (measures: Measure[], side = 1024) => ({
    width: side,
    height: side,
    measures: [{ id: 'noiseLevel' as const, value: 0 }, ...measures],
    segments: [],
  });

  it('測定値が高いほど生成画像寄りになり、しきい値の間は判定不能', () => {
    const high = fuse(measured([{ id: 'spectrumSlope', value: -0.2 }]), model);
    const middle = fuse(measured([{ id: 'spectrumSlope', value: -2 }]), model);
    const low = fuse(measured([{ id: 'spectrumSlope', value: -3.9 }]), model);

    expect(high.state).toBe('synthetic');
    expect(low.state).toBe('camera');
    expect(middle).toMatchObject({ state: 'undetermined', doubts: ['mixed'] });
    expect(high.probability).toBeGreaterThan(middle.probability);
    expect(middle.probability).toBeGreaterThan(low.probability);
  });

  it('小さい画像は判定不能', () => {
    const report = fuse(measured([{ id: 'spectrumSlope', value: -0.2 }], 300), model);

    expect(report).toMatchObject({ state: 'undetermined', doubts: ['small'] });
  });

  it('カメラ由来の痕跡があれば、生成画像寄りの結果を採用しない', () => {
    const report = fuse(
      measured([
        { id: 'spectrumSlope', value: -0.2 },
        { id: 'aberration', value: 14 },
      ]),
      model,
    );

    expect(report).toMatchObject({
      state: 'undetermined',
      doubts: ['conflict'],
      cameraTraces: ['aberration'],
    });
  });
});

describe('全体', () => {
  it('中心から外へ広がる色ずれを、倍率色収差として拾う', () => {
    const size = 768;
    const green = blur(noisePlane(10, 70, size));
    const shifted = (rate: number): Plane => {
      const out = plane(size, size);

      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const sx = Math.min(size - 2, Math.max(0, size / 2 + (x - size / 2) * (1 + rate)));
          const sy = Math.min(size - 2, Math.max(0, size / 2 + (y - size / 2) * (1 + rate)));
          const x0 = Math.floor(sx);
          const y0 = Math.floor(sy);
          const i = y0 * size + x0;
          const top = green.data[i] + (green.data[i + 1] - green.data[i]) * (sx - x0);
          const bottom =
            green.data[i + size] + (green.data[i + size + 1] - green.data[i + size]) * (sx - x0);

          out.data[y * size + x] = top + (bottom - top) * (sy - y0);
        }
      }

      return out;
    };

    const aligned = measure(toPixels(green));
    const fringed = measure(toPixels(shifted(0.003), green, shifted(-0.003)));

    expect(valueOf(aligned.measures, 'aberration') ?? 0).toBeLessThan(4);
    expect(valueOf(fringed.measures, 'aberration')!).toBeGreaterThan(15);
    expect(fringed.measures.every((item) => Number.isFinite(item.value))).toBe(true);
  });
});

describe('統計的特徴', () => {
  it('620 個の有限な値を返し、分類器の値も有限', () => {
    const features = statistics(prepare(toPixels(noisePlane(21, 30, 512))));

    expect(features).toHaveLength(620);
    expect(features.every(Number.isFinite)).toBe(true);
    expect(Number.isFinite(classify(features))).toBe(true);
  });

  it('同じ画像からは同じ値、質感の違う画像からは違う値になる', () => {
    const rough = statistics(prepare(toPixels(noisePlane(22, 40, 512))));
    const again = statistics(prepare(toPixels(noisePlane(22, 40, 512))));
    const smooth = statistics(prepare(toPixels(noisePlane(22, 4, 512))));

    expect(Array.from(again)).toEqual(Array.from(rough));
    expect(classify(smooth)).not.toBeCloseTo(classify(rough), 3);
  });
});

describe('学習済みモデルによる解析', () => {
  const size = 640;
  const eyes: [number, number][] = [
    [240, 300],
    [400, 300],
  ];

  function portrait(shift: number): Frame {
    const face = plane(size, size);
    face.data.fill(90);

    const dot = (cx: number, cy: number): void => {
      for (let y = -2; y <= 2; y++) {
        for (let x = -2; x <= 2; x++) face.data[(cy + y) * size + cx + x] = 250;
      }
    };

    dot(eyes[0][0] + 6, eyes[0][1] - 4);
    dot(eyes[1][0] + 6 + shift, eyes[1][1] - 4);

    return { ...prepare(toPixels(face)), red: face, green: face, blue: face };
  }

  const infer: Infer = async (model, data) => {
    if (model === 'taesd') return [data.map((value) => value * 0.9)];
    if (model === 'probe') return [Float32Array.of(Math.hypot(...data))];

    if (model === 'dinov2') {
      const out = new Float32Array(257 * 384);
      for (let i = 0; i < out.length; i++) out[i] = data[i] + Math.sin(i);

      return [out];
    }

    const outputs = [6400, 1600, 400, 6400, 1600, 400, 6400, 1600, 400, 6400, 1600, 400].map(
      (cells, index) => new Float32Array(cells * (index < 6 ? 1 : index < 9 ? 4 : 10)),
    );
    const cell = 9 * 40 + 10;

    outputs[1][cell] = 0.95;
    outputs[4][cell] = 0.95;
    eyes.forEach(([x, y], k) => {
      outputs[10][cell * 10 + 2 * k] = x / 16 - 10;
      outputs[10][cell * 10 + 2 * k + 1] = y / 16 - 9;
    });

    return outputs;
  };

  it('特徴の安定性・再構築誤差・分類器の値を返す', async () => {
    const result = await learned(prepare(toPixels(noisePlane(11, 40, size))), infer);

    expect(valueOf(result, 'rigidStability')!).toBeGreaterThan(0.5);
    expect(valueOf(result, 'autoencoderError')!).toBeLessThan(0);
    expect(valueOf(result, 'autoencoderSimilarity')!).toBeGreaterThan(0.5);
    expect(valueOf(result, 'featureProbe')!).toBeCloseTo(2, 4);
  });

  it('分類器に渡す特徴は、4 種類の単位ベクトルを並べたもの', async () => {
    const features = await embed(prepare(toPixels(noisePlane(11, 40, size))), infer);

    expect(features).toHaveLength(4 * 384);
    expect(Math.hypot(...features!.subarray(0, 384))).toBeCloseTo(1, 4);
    expect(Math.hypot(...features!.subarray(3 * 384))).toBeCloseTo(1, 4);
  });

  it('両目の反射が同じ位置なら小さく、ずれていれば大きく測る', async () => {
    const same = await learned(portrait(0), infer);
    const moved = await learned(portrait(14), infer);

    expect(valueOf(same, 'cornealMismatch')!).toBeLessThan(0.01);
    expect(valueOf(moved, 'cornealMismatch')!).toBeGreaterThan(0.06);
  });

  it('顔が無い画像では、目の反射は測らない', async () => {
    const none: Infer = async (model, data, dims) =>
      model === 'yunet'
        ? (await infer(model, data, dims)).map((out) => out.fill(0))
        : infer(model, data, dims);
    const result = await learned(prepare(toPixels(noisePlane(12, 40, size))), none);

    expect(valueOf(result, 'cornealMismatch')).toBeUndefined();
  });
});
