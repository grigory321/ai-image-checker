import { describe, expect, it } from 'vitest';
import { canvasKeyEvidence, canvasKeyMatching } from '../src/core/canvasevidence';
import { buildCanvasKey, canvasLuma, canvasParts, resizePlane } from '../src/core/canvaskey';
import { mulberry32 } from '../src/core/phasetest';
import type { Pixels } from '../src/core/types';
import {
  type Quad,
  invert3,
  refineWarp,
  restoreWarp,
  squareToQuad,
  warpCandidates,
} from '../src/core/warpscan';

const SIZE = 512;
const GRID = 192;

function grid(seed: number): Float64Array {
  const rand = mulberry32(seed);
  return Float64Array.from({ length: GRID * GRID }, () => (rand() < 0.5 ? -1 : 1));
}

function picture(w: number, h: number, seed: number, pat?: Float64Array, amp = 0.9): Float64Array {
  const rand = mulberry32(seed);
  const p = pat ? resizePlane(pat, GRID, GRID, w, h) : undefined;
  const out = new Float64Array(w * h);
  const fx = 0.004 + rand() * 0.01;
  const fy = 0.004 + rand() * 0.01;
  const ph = rand() * 6;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++)
      out[y * w + x] =
        150 +
        50 * Math.sin(x * fx + ph) * Math.cos(y * fy) +
        (rand() - 0.5) * 3 +
        (p ? p[y * w + x] * amp : 0);
  }
  return out;
}

const toPixels = (v: Float64Array, w: number, h: number): Pixels => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v[i];
    data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
};

function remap(
  src: Float64Array,
  w: number,
  h: number,
  ow: number,
  oh: number,
  at: (x: number, y: number) => [number, number],
): Float64Array {
  const out = new Float64Array(ow * oh).fill(150);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const [u, v] = at(x, y);
      if (u < 0 || v < 0 || u > w - 1 || v > h - 1) continue;
      const x0 = Math.min(w - 2, Math.floor(u));
      const y0 = Math.min(h - 2, Math.floor(v));
      const fx = u - x0;
      const fy = v - y0;
      const i = y0 * w + x0;
      out[y * ow + x] =
        (1 - fy) * ((1 - fx) * src[i] + fx * src[i + 1]) +
        fy * ((1 - fx) * src[i + w] + fx * src[i + w + 1]);
    }
  }
  return out;
}

describe('枠ごとのせん断・台形歪み (変形の量を総当たりで探して、元の枠に戻す)', () => {
  const W = 720;
  const H = 900;
  const pat = grid(11);
  const sizes: [number, number][] = [
    [640, 480],
    [480, 640],
    [600, 600],
    [720, 400],
    [512, 768],
    [800, 560],
    [448, 448],
    [560, 720],
  ];
  const key = buildCanvasKey(
    'warptest',
    'テスト',
    'Google',
    sizes.map(([w, h], i) => canvasParts(toPixels(picture(w, h, 60 + i, pat), w, h), SIZE, true)!),
    SIZE,
    true,
  );

  const A = 0.03;
  const OW = Math.floor(W - A * H);
  const sheared = (seed: number, p?: Float64Array) =>
    toPixels(
      remap(picture(W, H, seed, p), W, H, OW, H, (x, y) => [x + A * y, y]),
      OW,
      H,
    );

  const K = 0.04;
  const keystone = (seed: number, p?: Float64Array) => {
    const m = squareToQuad([
      [K, 0],
      [1 - K, 0],
      [1, 1],
      [0, 1],
    ]);
    return toPixels(
      remap(picture(W, H, seed, p), W, H, W, H, (x, y) => {
        const u = (x + 0.5) / W;
        const v = (y + 0.5) / H;
        const d = m[6] * u + m[7] * v + m[8];
        return [
          ((m[0] * u + m[1] * v + m[2]) / d) * W - 0.5,
          ((m[3] * u + m[4] * v + m[5]) / d) * H - 0.5,
        ];
      }),
      W,
      H,
    );
  };

  it('射影変換: 単位正方形の四隅が四辺形の四隅に写り、逆変換で戻る', () => {
    const q: Quad = [
      [0.1, 0.05],
      [0.9, 0.0],
      [1.0, 0.95],
      [0.02, 1.0],
    ];
    const m = squareToQuad(q);
    const at = (t: readonly number[], x: number, y: number) => {
      const d = t[6] * x + t[7] * y + t[8];
      return [(t[0] * x + t[1] * y + t[2]) / d, (t[3] * x + t[4] * y + t[5]) / d];
    };
    const corners = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    corners.forEach(([x, y], i) => {
      const p = at(m, x, y);
      expect(p[0]).toBeCloseTo(q[i][0], 9);
      expect(p[1]).toBeCloseTo(q[i][1], 9);
      const back = at(invert3(m), p[0], p[1]);
      expect(back[0]).toBeCloseTo(x, 9);
      expect(back[1]).toBeCloseTo(y, 9);
    });
  });

  it('せん断の種類と量を読み取り、元の枠の大きさに戻せる', { timeout: 120_000 }, () => {
    const px = sheared(71, pat);
    const luma = canvasLuma(px)!;
    const hits = warpCandidates(luma, OW, H, [key]);
    expect(hits).toHaveLength(1);
    expect(hits[0].kind).toBe('shear-x');
    expect(hits[0].shape).toBe('crop');
    expect(Math.abs(hits[0].amount - A)).toBeLessThan(0.003);
    const fixed = refineWarp(luma, OW, H, hits[0]);
    expect(fixed.z).toBeGreaterThanOrEqual(hits[0].z);

    expect(Math.abs(fixed.quad[1][0] - OW / W)).toBeLessThan(0.004);
    expect(Math.abs(fixed.quad[3][0] - (A * H) / W)).toBeLessThan(0.004);
    const back = restoreWarp(luma, OW, H, fixed.quad, 150);
    expect(Math.abs(back.w - W)).toBeLessThan(6);
    expect(Math.abs(back.h - H)).toBeLessThan(6);

    const plain = sheared(72);
    expect(warpCandidates(canvasLuma(plain)!, OW, H, [key])).toHaveLength(0);
  });

  const deepMarks = (px: Pixels, word: string) => {
    expect(canvasKeyEvidence(px, [key]).some((e) => e.category === 'watermark')).toBe(false);
    const stages: string[] = [];
    const marks = canvasKeyMatching(px, [key], 'deep', (s) => {
      stages.push(s);
    })
      .finish()
      .filter((e) => e.category === 'watermark');
    expect(marks).toHaveLength(1);
    expect(marks[0].id).toBe('canvasprint-warptest');
    expect(marks[0].title).toContain(`${word}を戻し、元の枠を復元して照合`);
    expect(marks[0].detail).toContain('枠ごと歪められている');
    expect(stages).toContain('せん断・台形歪みの総当たり');
  };

  it(
    '徹底検査: せん断のある画像を、歪みを戻して照合する (ふつうの照合では一致しない)',
    { timeout: 240_000 },
    () => {
      deepMarks(sheared(73, pat), '横方向のせん断 3.0%');
    },
  );

  it('徹底検査: 台形歪みのある画像を、歪みを戻して照合する', { timeout: 240_000 }, () => {
    deepMarks(keystone(74, pat), '台形歪み (上辺 4.0%)');
  });

  it('徹底検査: パターンの無い絵は一致しない (調べた内容が出る)', { timeout: 240_000 }, () => {
    const none = canvasKeyMatching(sheared(75), [key], 'deep').finish();
    expect(none.map((e) => e.id)).toEqual(['canvasprint-deep-none']);
    expect(none[0].title).toContain('徹底検査でも、画素の指紋は一致しませんでした');
    expect(none[0].title).toContain('等分した');
  });

  it(
    '徹底検査: 元の画像と左右反転を継ぎ目なく並べた画像を、等分した区画で照合する',
    { timeout: 240_000 },
    () => {
      const src = picture(W, H, 76, pat);
      const side = new Float64Array(2 * W * H);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          side[y * 2 * W + x] = src[y * W + x];
          side[y * 2 * W + 2 * W - 1 - x] = src[y * W + x];
        }
      }
      const px = toPixels(side, 2 * W, H);
      expect(canvasKeyEvidence(px, [key]).some((e) => e.category === 'watermark')).toBe(false);
      const marks = canvasKeyMatching(px, [key], 'deep')
        .finish()
        .filter((e) => e.category === 'watermark');
      expect(marks).toHaveLength(1);
      expect(marks[0]).toMatchObject({ id: 'canvasprint-warptest-panel', direction: 'ai-edit' });
      expect(marks[0].title).toContain('画像の一部 (全体を等分した区画) が一致');
    },
  );
});
