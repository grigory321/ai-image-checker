import { describe, expect, it } from 'vitest';
import { canvasKeyEvidence } from '../src/core/canvasevidence';
import { buildCanvasKey, canvasParts, resizePlane } from '../src/core/canvaskey';
import { centerTurns, flatKey, restoreFrame, straightenScale } from '../src/core/centerturn';
import { mulberry32 } from '../src/core/phasetest';
import type { Pixels } from '../src/core/types';

const SIZE = 512;
const GRID = 192;

function grid(seed: number): Float64Array {
  const rand = mulberry32(seed);
  return Float64Array.from({ length: GRID * GRID }, () => (rand() < 0.5 ? -1 : 1));
}

function picture(
  w: number,
  h: number,
  seed: number,
  pat?: Float64Array,
  amp = 0.9,
  wave = 0,
): Float64Array {
  const rand = mulberry32(seed);
  const p = pat ? resizePlane(pat, GRID, GRID, w, h) : undefined;
  const out = new Float64Array(w * h);
  const fx = 0.004 + rand() * 0.01;
  const fy = 0.004 + rand() * 0.01;
  const ph = rand() * 6;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const stripe = wave
        ? wave * Math.sin(2 * Math.PI * ((10 * (x + 0.5)) / w + (60 * (y + 0.5)) / h))
        : 0;
      out[y * w + x] =
        140 +
        50 * Math.sin(x * fx + ph) * Math.cos(y * fy) +
        (rand() - 0.5) * 3 +
        (p ? p[y * w + x] * amp : 0) +
        stripe;
    }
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

function straighten(
  src: Float64Array,
  w: number,
  h: number,
  deg: number,
  scale = 1,
): { v: Float64Array; w: number; h: number } {
  const phi = (deg * Math.PI) / 180;
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  const sc = Math.min(
    w / (w * Math.abs(c) + h * Math.abs(s)),
    h / (w * Math.abs(s) + h * Math.abs(c)),
  );
  const cw = Math.floor(w * sc) - 2;
  const ch = Math.floor(h * sc) - 2;
  const cut = new Float64Array(cw * ch);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const dx = x - (cw - 1) / 2;
      const dy = y - (ch - 1) / 2;
      const u = cx + c * dx + s * dy;
      const v = cy - s * dx + c * dy;
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = u - x0;
      const fy = v - y0;
      cut[y * cw + x] =
        (1 - fy) * ((1 - fx) * src[y0 * w + x0] + fx * src[y0 * w + x0 + 1]) +
        fy * ((1 - fx) * src[(y0 + 1) * w + x0] + fx * src[(y0 + 1) * w + x0 + 1]);
    }
  }
  if (scale === 1) return { v: cut, w: cw, h: ch };
  const nw = Math.round(cw * scale);
  const nh = Math.round(ch * scale);
  return { v: resizePlane(cut, cw, ch, nw, nh), w: nw, h: nh };
}

describe('中心のまわりに回転された画像 (極座標での相関から角度と倍率を読み取り、元の枠を復元して照合する)', () => {
  const W = 900;
  const H = 1200;
  const pat = grid(9);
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
    'turnframe',
    'テスト',
    'Google',
    sizes.map(([w, h], i) => canvasParts(toPixels(picture(w, h, 60 + i, pat), w, h), SIZE, true)!),
    SIZE,
    true,
  );
  const rad = (deg: number) => (deg * Math.PI) / 180;

  it(
    '回転して中央を切り抜き、縮小した画像から、回転角と元の枠の大きさを読み取る',
    { timeout: 120_000 },
    () => {
      for (const [deg, scale] of [
        [4, 0.8],
        [-23, 1],
      ] as const) {
        const shot = straighten(picture(W, H, 71, pat), W, H, deg, scale);
        const [turn] = centerTurns(shot.v, shot.w, shot.h, [key]);
        expect(turn).toBeDefined();

        expect(Math.abs(turn.theta - rad(deg))).toBeLessThan(rad(0.2));
        expect(Math.abs(turn.scale / straightenScale(rad(deg), W, H) - 1)).toBeLessThan(0.01);
        const back = restoreFrame(
          shot.v,
          shot.w,
          shot.h,
          turn.theta,
          shot.w * turn.scale,
          shot.h * turn.scale,
          140,
        );
        expect(Math.abs(back.w / back.h - W / H)).toBeLessThan(0.01);
      }
    },
  );

  it('回転された画像の固定パターンを、元の枠を復元してから照合する', { timeout: 180_000 }, () => {
    const shot = straighten(picture(W, H, 72, pat), W, H, 4, 0.8);
    const px = toPixels(shot.v, shot.w, shot.h);
    const ev = canvasKeyEvidence(px, [key]);
    const marks = ev.filter((e) => e.category === 'watermark');
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ id: 'canvasprint-turnframe', direction: 'ai' });
    expect(marks[0].title).toContain('4.0° の回転を戻し、元の枠を復元して照合');
    expect(marks[0].detail).toContain('時計回り');
    expect(marks[0].detail).toContain('傾き補正');
  });

  it(
    '鍵の周期成分にだけ重なる画像 (縞や網点のある画像) は、回転と倍率を探しても一致としない',
    { timeout: 240_000 },
    () => {
      const striped = buildCanvasKey(
        'turnstripe',
        'テスト',
        'Google',
        sizes.map(([w, h], i) =>
          canvasParts(toPixels(picture(w, h, 80 + i, pat, 0.9, 1.5), w, h), SIZE, true)!,
        ),
        SIZE,
        true,
      );

      const flat = flatKey(striped);
      const corr = (a: ArrayLike<number>, b: ArrayLike<number>) => {
        let ab = 0;
        let aa = 0;
        let bb = 0;
        for (let i = 0; i < a.length; i++) {
          ab += a[i] * b[i];
          aa += a[i] * a[i];
          bb += b[i] * b[i];
        }
        return ab / Math.sqrt(aa * bb);
      };
      const stripe = Float64Array.from({ length: SIZE * SIZE }, (_, i) =>
        Math.sin(
          2 *
            Math.PI *
            ((10 * ((i % SIZE) + 0.5)) / SIZE + (60 * (Math.floor(i / SIZE) + 0.5)) / SIZE),
        ),
      );
      expect(Math.abs(corr(striped.data, stripe))).toBeGreaterThan(0.5);
      expect(Math.abs(corr(flat, stripe))).toBeLessThan(0.05);
      expect(corr(flat, resizePlane(pat, GRID, GRID, SIZE, SIZE))).toBeGreaterThan(0.3);

      const fake = straighten(picture(W, H, 75, undefined, 0, 4), W, H, 4, 0.8);
      expect(
        canvasKeyEvidence(toPixels(fake.v, fake.w, fake.h), [striped]).map((e) => e.id),
      ).toEqual(['canvasprint-none']);

      const real = straighten(picture(W, H, 76, pat, 0.9, 1.5), W, H, 4, 0.8);
      expect(
        canvasKeyEvidence(toPixels(real.v, real.w, real.h), [striped]).some(
          (e) => e.category === 'watermark' && e.title.includes('元の枠を復元して照合'),
        ),
      ).toBe(true);
    },
  );

  it(
    'パターンの無い画像・別のパターンの画像は、回転されていても一致としない',
    { timeout: 180_000 },
    () => {
      const plain = straighten(picture(W, H, 73), W, H, 4, 0.8);
      expect(
        canvasKeyEvidence(toPixels(plain.v, plain.w, plain.h), [key]).map((e) => e.id),
      ).toEqual(['canvasprint-none']);
      const other = straighten(picture(W, H, 74, grid(10)), W, H, -6);
      expect(
        canvasKeyEvidence(toPixels(other.v, other.w, other.h), [key]).map((e) => e.id),
      ).toEqual(['canvasprint-none']);
    },
  );
});
