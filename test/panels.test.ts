import { describe, expect, it } from 'vitest';
import { canvasKeyEvidence, canvasKeyMatching } from '../src/core/canvasevidence';
import { buildCanvasKey, canvasParts, resizePlane } from '../src/core/canvaskey';
import { findRegions } from '../src/core/panels';
import { mulberry32 } from '../src/core/phasetest';
import { attribute } from '../src/core/provider';
import type { Pixels } from '../src/core/types';
import { decide } from '../src/core/verdict';
import { visibleEvidence } from '../src/core/visible';

const SIZE = 512;
const GRID = 192;

function grid(seed: number): Float64Array {
  const rand = mulberry32(seed);
  return Float64Array.from({ length: GRID * GRID }, () => (rand() < 0.5 ? -1 : 1));
}

function image(w: number, h: number, seed: number, pat?: Float64Array, base = 128): Pixels {
  const rand = mulberry32(seed);
  const p = pat ? resizePlane(pat, GRID, GRID, w, h) : undefined;
  const data = new Uint8ClampedArray(w * h * 4);
  const fx = 0.004 + rand() * 0.01;
  const fy = 0.004 + rand() * 0.01;
  const ph = rand() * 6;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v =
        base +
        50 * Math.sin(x * fx + ph) * Math.cos(y * fy) +
        (rand() - 0.5) * 3 +
        (p ? p[y * w + x] * 0.7 : 0);
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function sideBySide(...parts: Pixels[]): Pixels {
  const h = parts[0].height;
  const w = parts.reduce((a, p) => a + p.width, 0);
  const data = new Uint8ClampedArray(w * h * 4);
  let x0 = 0;
  for (const p of parts) {
    for (let y = 0; y < h; y++)
      data.set(p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4), (y * w + x0) * 4);
    x0 += p.width;
  }
  return { width: w, height: h, data };
}

function padded(p: Pixels, margin: number, color: number): Pixels {
  const w = p.width + margin * 2;
  const h = p.height + margin * 2;
  const data = new Uint8ClampedArray(w * h * 4).fill(color);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  for (let y = 0; y < p.height; y++)
    data.set(
      p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4),
      ((y + margin) * w + margin) * 4,
    );
  return { width: w, height: h, data };
}

describe('並べられた画像の区画', () => {
  it('横に並べた 2 枚の境界を継ぎ目として見つける', () => {
    const r = findRegions(
      sideBySide(image(600, 480, 1, undefined, 90), image(640, 480, 2, undefined, 170)),
    );
    expect(r.map((x) => [x.x, x.y, x.w, x.h])).toEqual([
      [600, 0, 640, 480],
      [0, 0, 600, 480],
    ]);
  });

  it('1 枚の絵には継ぎ目が無い', () => {
    expect(findRegions(image(1200, 800, 3))).toEqual([]);
  });

  it('画像の一部にしか続かない直線 (水平線や手すりのようなもの) は、継ぎ目としない', () => {
    const px = image(1200, 800, 5);
    for (let y = 400; y < 800; y++)
      for (let x = 0; x < 660; x++)
        for (let c = 0; c < 3; c++)
          px.data[(y * 1200 + x) * 4 + c] = Math.min(255, px.data[(y * 1200 + x) * 4 + c] + 60);
    expect(findRegions(px)).toEqual([]);
  });

  it('余白を足した画像では、内側の画像が区画になる', () => {
    const r = findRegions(padded(image(700, 500, 4, undefined, 110), 120, 255));
    expect(r.map((x) => [x.x, x.y, x.w, x.h])).toContainEqual([120, 120, 700, 500]);
  });
});

describe('区画ごとの照合', () => {
  const pat = grid(5);
  const parts = [
    [640, 480],
    [480, 640],
    [600, 600],
    [720, 400],
    [512, 768],
    [800, 560],
  ].map(([w, h], i) => canvasParts(image(w, h, 10 + i, pat), SIZE, true)!);
  const key = buildCanvasKey('test', 'テスト', 'Google (Gemini / Imagen)', parts, SIZE, true);

  it('写真と生成画像を並べた比較画像では、生成画像の区画だけが一致し、「一部の領域」と判定する', () => {
    const px = sideBySide(image(600, 480, 60, undefined, 80), image(640, 480, 61, pat, 170));
    const ev = canvasKeyEvidence(px, [key]);
    expect(ev.map((e) => e.id)).toEqual(['canvasprint-test-panel']);
    expect(ev[0]).toMatchObject({
      direction: 'ai-edit',
      category: 'watermark',
      provider: 'Google (Gemini / Imagen)',
    });
    expect(ev[0].detail).toContain('左から 48%〜100%');
    const v = decide(ev);
    expect(v.level).toBe('ai-edit');
    expect(v.label).toBe('Google の生成画像を含みます (一部の領域)');
  });

  it('どの区画にもパターンが無ければ、一致しなかった値だけを返す', () => {
    const ev = canvasKeyEvidence(
      sideBySide(image(600, 480, 62, undefined, 80), image(640, 480, 63, undefined, 170)),
      [key],
    );
    expect(ev.map((e) => e.id)).toEqual(['canvasprint-none']);
    expect(ev[0].title).toContain('2 区画を個別に照合');
  });

  it('区画での一致でも、Google の SynthID 入りと推定する', () => {
    const ev = canvasKeyEvidence(
      sideBySide(image(600, 480, 60, undefined, 80), image(640, 480, 61, pat, 170)),
      [{ ...key, id: 'google' }],
    );
    expect(attribute(ev, undefined, []).synthid.status).toBe('inferred');
  });

  it(
    '画像の中に小さく置かれた画像 (幅が全体の 4 割) は、ゆるめた基準でだけ区画になり、徹底検査で一致する',
    { timeout: 240_000 },
    () => {
      const W = 1200;
      const H = 1000;
      const bg = image(W, H, 71, undefined, 110);
      const small = image(480, 400, 72, pat, 170);
      const ox = 333;
      const oy = 417;
      for (let y = 0; y < 400; y++)
        bg.data.set(small.data.subarray(y * 480 * 4, (y + 1) * 480 * 4), ((y + oy) * W + ox) * 4);
      const want = { x: ox, y: oy, w: 480, h: 400 };
      expect(findRegions(bg)).not.toContainEqual(want);
      expect(findRegions(bg, true)).toContainEqual(want);

      const two = sideBySide(image(700, 500, 73), image(700, 500, 74, undefined, 60));
      expect(findRegions(two).length).toBeGreaterThan(0);
      for (const r of findRegions(two)) expect(findRegions(two, true)).not.toContainEqual(r);

      expect(canvasKeyEvidence(bg, [key]).some((e) => e.category === 'watermark')).toBe(false);
      const marks = canvasKeyMatching(
        bg,
        [key],
        'deep',
        (stage) => stage === '小さく置かれた画像の照合',
      )
        .finish()
        .filter((e) => e.category === 'watermark');
      expect(marks).toHaveLength(1);
      expect(marks[0]).toMatchObject({ id: 'canvasprint-test-panel', direction: 'ai-edit' });
      expect(marks[0].title).toContain('画像の一部 (小さく置かれた画像) が一致');

      const plain = image(W, H, 75, undefined, 110);
      const other = image(480, 400, 76, undefined, 170);
      for (let y = 0; y < 400; y++)
        plain.data.set(
          other.data.subarray(y * 480 * 4, (y + 1) * 480 * 4),
          ((y + oy) * W + ox) * 4,
        );
      const none = canvasKeyMatching(
        plain,
        [key],
        'deep',
        (stage) => stage === '小さく置かれた画像の照合',
      ).finish();
      expect(none.map((e) => e.id)).toEqual(['canvasprint-deep-none']);
    },
  );
});

describe('区画の右下の可視透かし', () => {
  const withSparkle = (bg: Pixels, r: number, dist: number): Pixels => {
    const cx = bg.width - dist;
    const cy = bg.height - dist;
    for (let y = Math.floor(cy - r * 1.2); y < cy + r * 1.2; y++) {
      for (let x = Math.floor(cx - r * 1.2); x < cx + r * 1.2; x++) {
        let cover = 0;
        for (let j = 0; j < 3; j++) {
          for (let i = 0; i < 3; i++) {
            const u = Math.abs((x + (i + 0.5) / 3 - cx) / r);
            const v = Math.abs((y + (j + 0.5) / 3 - cy) / r);
            if ((u / 0.94) ** 0.66 + (v / 0.94) ** 0.66 <= 1) cover += 1 / 9;
          }
        }
        if (cover === 0) continue;
        const k = (y * bg.width + x) * 4;
        for (let c = 0; c < 3; c++)
          bg.data[k + c] = bg.data[k + c] * (1 - 0.5 * cover) + 255 * 0.5 * cover;
      }
    }
    return bg;
  };

  it('左の区画が Gemini の出力なら、その右下 (継ぎ目の手前) の透かしを見つける', () => {
    const px = sideBySide(
      withSparkle(image(640, 560, 70, undefined, 90), 24, 49),
      image(600, 560, 71, undefined, 170),
    );
    const ev = visibleEvidence(px);
    expect(ev.map((e) => e.id)).toEqual(['visible-gemini-panel']);
    expect(ev[0]).toMatchObject({ direction: 'ai-edit', strength: 'strong' });
    expect(decide(attributeProvider(ev)).label).toBe('Google の生成画像を含みます (一部の領域)');
  });

  function attributeProvider(ev: ReturnType<typeof visibleEvidence>) {
    attribute(ev, undefined, []);
    return ev;
  }
  it('細い余白 (スマホの画面の左右など) や、画面の一部に表示された画像でも、画像の縁に沿った区画を見つける', () => {
    const pic = image(600, 500, 31);
    const w = 624;
    const h = 900;
    const phone: Pixels = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
    for (let y = 0; y < 500; y++)
      phone.data.set(pic.data.subarray(y * 600 * 4, (y + 1) * 600 * 4), ((y + 200) * w + 12) * 4);
    expect(findRegions(phone)).toContainEqual({ x: 12, y: 200, w: 600, h: 500 });

    const small = image(420, 560, 32);
    const sw = 1400;
    const sh = 800;
    const screen: Pixels = {
      width: sw,
      height: sh,
      data: new Uint8ClampedArray(sw * sh * 4).fill(245),
    };
    for (let y = 0; y < 560; y++)
      screen.data.set(
        small.data.subarray(y * 420 * 4, (y + 1) * 420 * 4),
        ((y + 100) * sw + 500) * 4,
      );
    const found = findRegions(screen);
    expect(found).toContainEqual({ x: 500, y: 100, w: 420, h: 560 });

    expect(found[0]).toEqual({ x: 500, y: 100, w: 420, h: 560 });

    const lined = image(600, 500, 34);
    for (let y = 0; y < 500; y++)
      for (let x = 300; x < 600; x++)
        for (let c = 0; c < 3; c++)
          lined.data[(y * 600 + x) * 4 + c] = Math.min(255, lined.data[(y * 600 + x) * 4 + c] + 60);
    const framed: Pixels = {
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4).fill(255),
    };
    for (let y = 0; y < 500; y++)
      framed.data.set(
        lined.data.subarray(y * 600 * 4, (y + 1) * 600 * 4),
        ((y + 200) * w + 12) * 4,
      );
    const parts = findRegions(framed);
    expect(parts[0]).toEqual({ x: 12, y: 200, w: 600, h: 500 });

    expect(findRegions(image(900, 700, 33))).toEqual([]);
  });

  it('コマ割りのある画像が、画面の部品 (帯・細い線) と一緒に写っていても、画像の全体を区画にする', () => {
    const sw = 1600;
    const sh = 900;
    const screen: Pixels = {
      width: sw,
      height: sh,
      data: new Uint8ClampedArray(sw * sh * 4).fill(255),
    };
    const fill = (x0: number, y0: number, x1: number, y1: number, v: number) => {
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++)
          for (let c = 0; c < 3; c++) screen.data[(y * sw + x) * 4 + c] = v;
    };
    fill(0, 0, 250, sh, 235);
    for (const y of [760, 820]) fill(400, y, 1300, y + 2, 128);
    for (const x of [400, 1298]) fill(x, 760, x + 2, 822, 128);
    const quads = [
      image(350, 280, 41, undefined, 70),
      image(350, 280, 42, undefined, 150),
      image(350, 280, 43, undefined, 190),
      image(350, 280, 44, undefined, 100),
    ];
    quads.forEach((q, i) => {
      const ox = 500 + (i % 2) * 350;
      const oy = 80 + (i >> 1) * 280;
      for (let y = 0; y < 280; y++)
        screen.data.set(q.data.subarray(y * 350 * 4, (y + 1) * 350 * 4), ((oy + y) * sw + ox) * 4);
    });
    const found = findRegions(screen);
    expect(found.length).toBeLessThanOrEqual(10);
    expect(found).toContainEqual({ x: 500, y: 80, w: 700, h: 560 });
  });

  it('3×3 に並べた画像では、1 枚 1 枚の区画を 6 個以上候補にする (つないだ区画で枠を使い切らない)', () => {
    const rows = [0, 1, 2].map((r) =>
      sideBySide(
        ...[0, 1, 2].map((c) =>
          image(400, 320, 50 + r * 3 + c, undefined, 60 + (((r * 3 + c) * 53) % 150)),
        ),
      ),
    );
    const w = 1200;
    const h = 960;
    const data = new Uint8ClampedArray(w * h * 4);
    rows.forEach((p, r) => data.set(p.data, r * 320 * w * 4));
    const found = findRegions({ width: w, height: h, data });
    const cells = found.filter((r) => r.w === 400 && r.h === 320);
    expect(cells.length).toBeGreaterThanOrEqual(6);
  });
});
