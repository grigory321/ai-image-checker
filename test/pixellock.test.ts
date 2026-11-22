import { describe, expect, it } from 'vitest';
import { canvasKeyEvidence, canvasKeyMatching, geometryHints } from '../src/core/canvasevidence';
import {
  type CanvasKey,
  buildCanvasKey,
  canvasLuma,
  canvasParts,
  plainLuma,
  resizePlane,
} from '../src/core/canvaskey';
import { LATTICE_TILT_MIN, latticeTilt } from '../src/core/openaitile';
import { mulberry32 } from '../src/core/phasetest';
import {
  ANGLE_MIN_Z,
  LOCK_LEVELS,
  LOCK_MIN_SIDE,
  pixelLockAngles,
  pixelLockAtScales,
  pixelLockSearch,
} from '../src/core/pixellock';
import type { Pixels } from '../src/core/types';

function pattern(w: number, h: number, seed: number): Float64Array {
  const rand = mulberry32(seed);
  return Float64Array.from({ length: w * h }, () => (rand() < 0.5 ? -1 : 1));
}

function plane(w: number, h: number, seed: number, pat?: Float64Array, amp = 0.7): Float64Array {
  const rand = mulberry32(seed);
  const fx = 0.004 + rand() * 0.01;
  const fy = 0.004 + rand() * 0.01;
  const ph = rand() * 6;
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      out[y * w + x] =
        128 +
        60 * Math.sin(x * fx + ph) * Math.cos(y * fy) +
        (rand() - 0.5) +
        (pat ? pat[y * w + x] * amp : 0);
  return out;
}

function pixels(luma: Float64Array, w: number, h: number): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = luma[i];
    data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}

function crop(
  src: Float64Array,
  w: number,
  x0: number,
  y0: number,
  cw: number,
  ch: number,
): Float64Array {
  const out = new Float64Array(cw * ch);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) out[y * cw + x] = src[(y + y0) * w + x + x0];
  return out;
}

function makeKey(id: string, w0: number, h0: number, pat: Float64Array): CanvasKey {
  const parts = [1, 2, 3, 4].map((i) =>
    canvasParts(pixels(plane(w0, h0, 100 + i, pat), w0, h0), 1024, true)!,
  );
  return {
    ...buildCanvasKey(id, 'テスト', 'OpenAI (ChatGPT / gpt-image)', parts, 1024, true),
    native: [w0, h0],
    aspect: [(w0 / h0) * 0.98, (w0 / h0) * 1.02],
    generation: 'テスト用',
  };
}

const search = (luma: Float64Array, w: number, h: number, keys: CanvasKey[]) =>
  pixelLockSearch(canvasLuma(pixels(luma, w, h))!, w, h, keys);

describe('画素に固定されたパターンの照合 (切り抜き・余白・拡大縮小)', () => {
  const pat = pattern(1024, 1024, 7);
  const key = makeKey('lock-1x1', 1024, 1024, pat);
  const full = plane(1024, 1024, 50, pat);

  it('拡大縮小なしの切り抜きを、位置を含めて照合できる', { timeout: 60_000 }, () => {
    const [t] = search(crop(full, 1024, 137, 59, 700, 620), 700, 620, [key]);
    expect(t.level).toBe('definitive');
    expect(t.scale).toBe(1);
    expect([t.x, t.y]).toEqual([137, 59]);
    expect(t.frame[0]).toBeCloseTo(700 / 1024, 2);
    expect(t.image).toEqual([1, 1]);
  });

  it('切り抜いてから縮小した画像を、倍率を探して照合できる', { timeout: 60_000 }, () => {
    const c = resizePlane(crop(full, 1024, 100, 60, 800, 800), 800, 800, 560, 560);
    const [t] = search(c, 560, 560, [key]);
    expect(t.level).toBe('definitive');
    expect(t.scale).toBeGreaterThan(0.697);
    expect(t.scale).toBeLessThan(0.703);
    expect(Math.abs(t.x - 100)).toBeLessThanOrEqual(2);
    expect(Math.abs(t.y - 60)).toBeLessThanOrEqual(2);
  });

  it(
    '余白を足したスクリーンショット風の画像 (縮小 + 余白) を照合できる',
    { timeout: 60_000 },
    () => {
      const small = resizePlane(full, 1024, 1024, 819, 819);
      const shot = new Float64Array(900 * 1100).fill(238);
      for (let y = 0; y < 819; y++)
        for (let x = 0; x < 819; x++) shot[(y + 90) * 900 + x + 40] = small[y * 819 + x];
      const [t] = search(shot, 900, 1100, [key]);
      expect(t.level).not.toBe('none');
      expect(t.scale).toBeGreaterThan(0.797);
      expect(t.scale).toBeLessThan(0.803);

      expect(t.frame[0]).toBeGreaterThan(0.98);
      expect(t.image[0]).toBeCloseTo(819 / 900, 1);
      expect(t.image[1]).toBeCloseTo(819 / 1100, 1);
    },
  );

  it('パターンの無い画像・別のパターンの画像には反応しない', { timeout: 60_000 }, () => {
    const none = search(plane(700, 620, 60), 700, 620, [key])[0];
    expect(none.level).toBe('none');
    expect(none.native!).toBeLessThan(LOCK_LEVELS.match - 1);
    const other = search(
      crop(plane(1024, 1024, 61, pattern(1024, 1024, 8)), 1024, 137, 59, 700, 620),
      700,
      620,
      [key],
    )[0];
    expect(other.level).toBe('none');
  });

  it(
    '縦長の出力サイズの鍵でも照合でき、判定の根拠に切り抜きの範囲が入る',
    { timeout: 90_000 },
    () => {
      const tallPat = pattern(1024, 1536, 9);
      const tall = makeKey('lock-2x3', 1024, 1536, tallPat);
      const img = plane(1024, 1536, 70, tallPat);
      const c = crop(img, 1024, 211, 480, 640, 900);
      const tr = search(c, 640, 900, [key, tall]);
      expect(tr[0].level).toBe('none');
      expect(tr[1].level).toBe('definitive');
      expect([tr[1].x, tr[1].y]).toEqual([211, 480]);
      const ev = canvasKeyEvidence(pixels(c, 640, 900), [key, tall]);
      expect(ev.length).toBe(1);
      expect(ev[0]).toMatchObject({
        id: 'canvasprint-lock-2x3',
        category: 'watermark',
        strength: 'definitive',
        direction: 'ai',
      });
      expect(ev[0].detail).toContain('切り抜いたもの');

      const whole = canvasKeyEvidence(pixels(img, 1024, 1536), [key, tall]);
      expect(whole.length).toBe(1);
      expect(whole[0].title).toContain('正規化座標');
    },
  );
});

describe('格子の周期から読んだ倍率での照合 (縮小・拡大された切り抜き)', () => {
  const pat = pattern(1086, 1448, 11);
  const key: CanvasKey = { ...makeKey('hint-tall', 1086, 1448, pat), lockNativeOnly: true };
  const full = plane(1086, 1448, 51, pat);
  const rx = 1086 / 1072;
  const ry = 1448 / 1440;

  it('格子の倍率から画像の倍率を求め、その倍率で切り抜きの位置を探す', { timeout: 120_000 }, () => {
    const w = Math.round(868 * 0.7);
    const h = Math.round(1158 * 0.7);
    const luma = canvasLuma(
      pixels(resizePlane(crop(full, 1086, 97, 131, 868, 1158), 868, 1158, w, h), w, h),
      LOCK_MIN_SIDE,
    )!;
    const [t] = pixelLockAtScales(luma, w, h, [key], [{ sx: 0.7 * rx, sy: 0.7 * ry }]);
    expect(t.level).not.toBe('none');
    expect(t.scale).toBeGreaterThan(0.695);
    expect(t.scale).toBeLessThan(0.705);
    expect(Math.abs(t.x - 97)).toBeLessThanOrEqual(2);
    expect(Math.abs(t.y - 131)).toBeLessThanOrEqual(2);
    expect(t.frame[0]).toBeCloseTo(0.8, 1);

    const [miss] = pixelLockAtScales(luma, w, h, [key], [{ sx: 0.8 * rx, sy: 0.8 * ry }]);
    expect(miss.level).toBe('none');
    expect(miss.tried).toBeGreaterThan(0);

    const [skip] = pixelLockAtScales(luma, w, h, [key], [{ sx: 0.7 * rx * 1.02, sy: 0.7 * ry }]);
    expect(skip.tried).toBe(0);

    expect(pixelLockAtScales(luma, w, h, [key], [{ sx: rx, sy: ry }])[0].tried).toBe(0);
  });
});

describe('回転された画像 (格子の傾きから角度を読み取って戻す)', () => {
  const W = 1024;
  const H = 1024;
  const pat = pattern(W, H, 13);
  const key: CanvasKey = { ...makeKey('turn-1x1', W, H, pat), lockNativeOnly: true };
  const rad = (deg: number) => (deg * Math.PI) / 180;

  const lattice = (x: number, y: number) => {
    let v = 0;
    for (const j of [2, 4, 6])
      v += Math.cos((2 * Math.PI * j * x) / 16 + j) + Math.cos((2 * Math.PI * j * y) / 16 + 2 * j);
    return 0.25 * v;
  };
  const withLattice = (src: Float64Array) =>
    Float64Array.from(src, (v, i) => v + lattice(i % W, Math.floor(i / W)));

  const turn = (src: Float64Array, phi: number): Float64Array => {
    const out = new Float64Array(W * H).fill(128);
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const cx = (W - 1) / 2;
    const cy = (H - 1) / 2;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const u = cx + c * (x - cx) + s * (y - cy);
        const v = cy - s * (x - cx) + c * (y - cy);
        const x0 = Math.floor(u);
        const y0 = Math.floor(v);
        if (x0 < 0 || y0 < 0 || x0 >= W - 1 || y0 >= H - 1) continue;
        const fx = u - x0;
        const fy = v - y0;
        out[y * W + x] =
          (1 - fy) * ((1 - fx) * src[y0 * W + x0] + fx * src[y0 * W + x0 + 1]) +
          fy * ((1 - fx) * src[(y0 + 1) * W + x0] + fx * src[(y0 + 1) * W + x0 + 1]);
      }
    }
    return out;
  };
  const full = withLattice(plane(W, H, 61, pat));

  it('格子の傾きから回転角を読み取り、戻してから切り抜きの位置を探す', { timeout: 120_000 }, () => {
    for (const deg of [2, -3.4]) {
      const px = pixels(turn(full, rad(deg)), W, H);

      expect(search(turn(full, rad(deg)), W, H, [key])[0].level).toBe('none');
      const tilts = latticeTilt(plainLuma(px), W, H);
      expect(tilts.length).toBeGreaterThan(0);
      expect(tilts[0].t).toBeGreaterThan(LATTICE_TILT_MIN);
      expect(Math.abs(tilts[0].theta - rad(deg))).toBeLessThan(rad(0.05));
      const ev = canvasKeyEvidence(px, [key]);
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({
        id: 'canvasprint-turn-1x1',
        category: 'watermark',
        direction: 'ai',
      });
      expect(ev[0].title).toContain(`${Math.abs(deg).toFixed(1)}° の回転を戻し`);

      expect(ev[0].detail).toContain(deg > 0 ? '反時計回りに' : '時計回りに');
    }
  });

  it(
    '幾何の手がかりを別に計算して渡しても、同じ根拠になる (2 段に分けた照合)',
    { timeout: 120_000 },
    () => {
      const px = pixels(turn(full, rad(2)), W, H);
      const hints = geometryHints(px);
      expect(hints.tilts!.length).toBeGreaterThan(0);
      expect(hints.scales).toBeDefined();
      const matching = canvasKeyMatching(px, [key]);
      expect(matching.needsGeometry).toBe(true);
      const ev = matching.finish(hints);
      expect(ev).toEqual(canvasKeyEvidence(px, [key]));
      expect(ev[0]).toMatchObject({ id: 'canvasprint-turn-1x1', category: 'watermark' });

      expect(matching.finish()).toBe(ev);

      expect(
        canvasKeyMatching(px, [key])
          .finish({ scales: [], tilts: [] })
          .map((e) => e.id),
      ).toEqual(['canvasprint-none']);

      expect(canvasKeyMatching(pixels(full, W, H), [key]).needsGeometry).toBe(false);
    },
  );

  it('回転していない画像・格子の無い画像では、回転角の候補を出さない', { timeout: 120_000 }, () => {
    expect(latticeTilt(full, W, H).filter((t) => Math.abs(t.theta) < rad(2))).toEqual([]);
    expect(canvasKeyEvidence(pixels(full, W, H), [key]).map((e) => e.id)).toEqual([
      'canvasprint-turn-1x1',
    ]);

    const plain = turn(plane(W, H, 62), rad(2));
    expect(latticeTilt(plain, W, H)).toEqual([]);
    expect(canvasKeyEvidence(pixels(plain, W, H), [key]).map((e) => e.id)).toEqual([
      'canvasprint-none',
    ]);
  });

  it(
    '格子の無い画像でも、倍率を探せる鍵 (粗い成分を持つ鍵) なら、鍵との相関で回転角を探す',
    { timeout: 180_000 },
    () => {
      const coarsePat = pattern(W, H, 21);
      const coarseKey = makeKey('turn-coarse', W, H, coarsePat);
      const img = plane(W, H, 71, coarsePat);
      for (const deg of [3, -6.4]) {
        const turned = turn(img, rad(deg));
        const px = pixels(turned, W, H);

        expect(
          latticeTilt(plainLuma(px), W, H).filter((t) => Math.abs(t.theta - rad(deg)) < rad(0.5)),
        ).toEqual([]);
        const angles = pixelLockAngles(canvasLuma(px, LOCK_MIN_SIDE)!, W, H, [coarseKey]);
        expect(angles.length).toBeGreaterThan(0);
        expect(angles[0].z).toBeGreaterThan(ANGLE_MIN_Z);
        expect(Math.abs(angles[0].theta - rad(deg))).toBeLessThan(rad(0.1));
        const ev = canvasKeyEvidence(px, [coarseKey]);
        expect(ev).toHaveLength(1);
        expect(ev[0]).toMatchObject({
          id: 'canvasprint-turn-coarse',
          category: 'watermark',
          direction: 'ai',
        });
        expect(ev[0].title).toContain(`${Math.abs(deg).toFixed(1)}° の回転を戻し`);
        expect(ev[0].detail).toContain('鍵を粗くしたもの');
      }

      for (const other of [plane(W, H, 72), plane(W, H, 73, pattern(W, H, 22))]) {
        const px = pixels(turn(other, rad(3)), W, H);
        expect(pixelLockAngles(canvasLuma(px, LOCK_MIN_SIDE)!, W, H, [coarseKey])).toEqual([]);
        expect(canvasKeyEvidence(px, [coarseKey]).map((e) => e.id)).toEqual(['canvasprint-none']);
      }

      expect(
        pixelLockAngles(canvasLuma(pixels(turn(full, rad(3)), W, H), LOCK_MIN_SIDE)!, W, H, [key]),
      ).toEqual([]);
    },
  );

  it(
    '格子はあるが固定パターンの無い画像は、角度を読み取れても一致としない',
    { timeout: 120_000 },
    () => {
      const other = turn(withLattice(plane(W, H, 63, pattern(W, H, 14))), rad(2));
      const tilts = latticeTilt(other, W, H);
      expect(Math.abs(tilts[0].theta - rad(2))).toBeLessThan(rad(0.05));
      const ev = canvasKeyEvidence(pixels(other, W, H), [key]);
      expect(ev.map((e) => e.id)).toEqual(['canvasprint-none']);
      expect(ev[0].title).toContain('回転を戻しての探索');
    },
  );
});
