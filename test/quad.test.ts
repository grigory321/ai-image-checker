import { describe, expect, it } from 'vitest';
import { canvasKeyEvidence } from '../src/core/canvasevidence';
import { buildCanvasKey, canvasParts, resizePlane } from '../src/core/canvaskey';
import { mulberry32 } from '../src/core/phasetest';
import { findQuad, rectifyQuad } from '../src/core/quad';
import type { Pixels } from '../src/core/types';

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

function homography(from: [number, number][], to: [number, number][]): number[] {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i];
    const [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let j = c; j < 9; j++) A[r][j] -= f * A[c][j];
    }
  }
  return A.map((row, i) => row[8] / row[i]);
}

function shoot(
  src: Float64Array,
  w: number,
  h: number,
  FW: number,
  FH: number,
  quad: [number, number][],
  seed: number,
): Pixels {
  const rand = mulberry32(seed);
  const out = new Float64Array(FW * FH);
  for (let i = 0; i < FW * FH; i++) out[i] = 45 + (rand() - 0.5) * 8;

  const m = homography(
    quad.map(([x, y]) => [x + 0.5, y + 0.5]),
    [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ],
  );
  for (let y = 0; y < FH; y++) {
    for (let x = 0; x < FW; x++) {
      const X = x + 0.5;
      const Y = y + 0.5;
      const den = m[6] * X + m[7] * Y + 1;
      const u = (m[0] * X + m[1] * Y + m[2]) / den - 0.5;
      const v = (m[3] * X + m[4] * Y + m[5]) / den - 0.5;
      if (u < -0.5 || v < -0.5 || u > w - 0.5 || v > h - 0.5) continue;
      const x0 = Math.min(w - 2, Math.max(0, Math.floor(u)));
      const y0 = Math.min(h - 2, Math.max(0, Math.floor(v)));
      const fx = Math.min(1, Math.max(0, u - x0));
      const fy = Math.min(1, Math.max(0, v - y0));
      const i = y0 * w + x0;
      out[y * FW + x] =
        (1 - fy) * ((1 - fx) * src[i] + fx * src[i + 1]) +
        fy * ((1 - fx) * src[i + w] + fx * src[i + w + 1]);
    }
  }
  return toPixels(out, FW, FH);
}

describe('撮影された紙・画面の枠 (四辺形を探して、正面から見た長方形に直す)', () => {
  const W = 720;
  const H = 960;
  const FW = 1000;
  const FH = 1200;

  const QUAD: [number, number][] = [
    [150, 140],
    [820, 95],
    [905, 1040],
    [95, 1090],
  ];
  const pat = grid(7);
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
    'quadtest',
    'テスト',
    'Google',
    sizes.map(([w, h], i) => canvasParts(toPixels(picture(w, h, 30 + i, pat), w, h), SIZE, true)!),
    SIZE,
    true,
  );

  it('四隅を 1 画素以内の誤差で読み取り、枠の中を長方形に戻せる', { timeout: 60_000 }, () => {
    const src = picture(W, H, 41);
    const shot = shoot(src, W, H, FW, FH, QUAD, 1);
    const quad = findQuad(shot)!;
    expect(quad).toBeDefined();

    quad.corners.forEach(([x, y], i) =>
      expect(Math.hypot(x - QUAD[i][0], y - QUAD[i][1])).toBeLessThan(1.5),
    );
    expect(quad.area).toBeGreaterThan(0.5);
    expect(quad.tilt).toBeGreaterThan(2);
    const flat = rectifyQuad(shot, quad);
    expect(Math.abs(flat.width - 745)).toBeLessThan(40);
    expect(Math.abs(flat.height - 950)).toBeLessThan(40);

    const back = resizePlane(
      Float64Array.from({ length: flat.width * flat.height }, (_, i) => flat.data[i * 4]),
      flat.width,
      flat.height,
      W,
      H,
    );
    let sab = 0;
    let saa = 0;
    let sbb = 0;
    for (let i = 0; i < W * H; i++) {
      const a = src[i] - 150;
      const b = back[i] - 150;
      sab += a * b;
      saa += a * a;
      sbb += b * b;
    }
    expect(sab / Math.sqrt(saa * sbb)).toBeGreaterThan(0.99);
  });

  it('枠の無い画像・軸にそろった長方形では、四辺形を返さない', { timeout: 60_000 }, () => {
    expect(findQuad(toPixels(picture(FW, FH, 42), FW, FH))).toBeUndefined();

    const straight: [number, number][] = [
      [140, 120],
      [860, 120],
      [860, 1080],
      [140, 1080],
    ];
    expect(findQuad(shoot(picture(W, H, 43), W, H, FW, FH, straight, 2))).toBeUndefined();

    const small: [number, number][] = [
      [400, 420],
      [690, 400],
      [700, 800],
      [380, 815],
    ];
    expect(findQuad(shoot(picture(W, H, 44), W, H, FW, FH, small, 3))).toBeUndefined();
  });

  it(
    '斜めから撮られた画像の固定パターンを、枠の中を正面に直してから照合する',
    { timeout: 120_000 },
    () => {
      const shot = shoot(picture(W, H, 45, pat), W, H, FW, FH, QUAD, 4);
      const ev = canvasKeyEvidence(shot, [key]);
      const marks = ev.filter((e) => e.category === 'watermark');
      expect(marks).toHaveLength(1);
      expect(marks[0]).toMatchObject({ id: 'canvasprint-quadtest-panel', direction: 'ai-edit' });
      expect(marks[0].title).toContain('写っている紙・画面の枠の中が一致');
      expect(marks[0].detail).toContain('正面から見た長方形');

      const plain = canvasKeyEvidence(shoot(picture(W, H, 46), W, H, FW, FH, QUAD, 5), [key]);
      expect(plain.map((e) => e.id)).toEqual(['canvasprint-none']);
      expect(plain[0].title).toContain('写っている枠 (紙・画面) の中を正面に直して照合 一致せず');
      expect(plain[0].detail).toContain('公式の検出器');
    },
  );
});
