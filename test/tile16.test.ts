import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/phasetest';
import { matchTile16, tile16, tile16Evidence } from '../src/core/tile16';
import { TILE16_FAMILIES } from '../src/core/tile16data';
import type { Pixels } from '../src/core/types';

function image(
  w: number,
  h: number,
  seed: number,
  cell?: (y: number, x: number) => number,
): Pixels {
  const rand = mulberry32(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v =
        128 +
        40 * Math.sin(x * 0.011) * Math.cos(y * 0.007) +
        (rand() - 0.5) * 4 +
        (cell ? cell(y, x) : 0);
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function crop(px: Pixels, dx: number, dy: number): Pixels {
  const w = px.width - dx;
  const h = px.height - dy;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    data.set(
      px.data.subarray(((y + dy) * px.width + dx) * 4, ((y + dy) * px.width + dx + w) * 4),
      y * w * 4,
    );
  return { width: w, height: h, data };
}

describe('再圧縮に耐える 16 画素周期の指紋', () => {
  const frames = TILE16_FAMILIES.find((f) => f.key === 'frames')!;
  const flux = TILE16_FAMILIES.find((f) => f.key === 'flux11pro')!;

  const pattern = (f: typeof frames) => (y: number, x: number) =>
    f.tile[(y & 15) * 16 + (x & 15)] * 12;

  it('同梱のタイルは、1/8 の倍数の周波数 (JPEG の升目と重なる成分) を含まない', () => {
    for (const f of TILE16_FAMILIES) {
      expect(f.tile).toHaveLength(256);

      let worst = 0;
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++)
          worst = Math.max(
            worst,
            Math.abs(
              f.tile[y * 16 + x] +
                f.tile[(y + 8) * 16 + x] +
                f.tile[y * 16 + x + 8] +
                f.tile[(y + 8) * 16 + x + 8],
            ),
          );
      expect(worst).toBeLessThan(0.002);
    }
  });

  it('系統のタイルを持つ画像を、その系統として見つける (ほかの系統とは取り違えない)', () => {
    for (const f of [frames, flux]) {
      const px = image(800, 640, 3, pattern(f));
      const t = tile16(px)!;
      expect(t.strength).toBeGreaterThan(10);
      const m = matchTile16(t.tile)!;
      expect(m.family.key).toBe(f.key);
      expect(m.score).toBeGreaterThan(0.9);
      expect([m.dx, m.dy]).toEqual([0, 0]);
      const ev = tile16Evidence(px);
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({
        id: `vaetile-${f.key}16`,
        category: 'watermark',
        strength: 'strong',
        direction: 'ai',
        provider: f.provider,
      });
      expect(ev[0].title).toContain('16 画素周期の指紋と一致');
    }
  });

  it('切り抜かれた画像では、升目の位置のずれを読み取る', () => {
    const px = crop(image(800, 640, 4, pattern(frames)), 5, 11);
    const m = matchTile16(tile16(px)!.tile)!;
    expect(m.family.key).toBe('frames');
    expect([m.dx, m.dy]).toEqual([5, 11]);
    expect(m.level).toBe('strong');
    expect(tile16Evidence(px)[0].detail).toContain('横 5・縦 11 画素ずれている');
  });

  it('パターンの無い画像と、8 画素周期だけのパターン (JPEG の升目のような成分) では一致しない', () => {
    expect(tile16Evidence(image(800, 640, 5))).toEqual([]);

    const blocky = image(800, 640, 6, (y, x) => ((y & 7) === 0 || (x & 7) === 0 ? 3 : 0));
    expect(tile16(blocky)!.strength).toBeLessThan(3);
    expect(tile16Evidence(blocky)).toEqual([]);

    expect(tile16(image(300, 300, 7))).toBeUndefined();
  });
});
