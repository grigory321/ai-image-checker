import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canvasKeyEvidence } from '../src/core/canvasevidence';
import {
  CANVAS_SIZE,
  type CanvasKey,
  buildCanvasKey,
  canvasCorrelation,
  canvasKeyQuality,
  canvasMatch,
  canvasParts,
  decodeCanvasKey,
  encodeCanvasKey,
  resizePlane,
} from '../src/core/canvaskey';
import { orientPixels } from '../src/core/openaitile';
import { mulberry32 } from '../src/core/phasetest';
import { attribute } from '../src/core/provider';
import type { Evidence, Pixels } from '../src/core/types';

const SIZE = 512;
const GRID = 192;

function grid(seed: number): Float64Array {
  const rand = mulberry32(seed);
  return Float64Array.from({ length: GRID * GRID }, () => (rand() < 0.5 ? -1 : 1));
}

function image(w: number, h: number, seed: number, pat?: Float64Array, amp = 0.7): Pixels {
  const rand = mulberry32(seed);
  const p = pat ? resizePlane(pat, GRID, GRID, w, h) : undefined;
  const data = new Uint8ClampedArray(w * h * 4);
  const fx = 0.004 + rand() * 0.01;
  const fy = 0.004 + rand() * 0.01;
  const ph = rand() * 6;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v =
        128 +
        60 * Math.sin(x * fx + ph) * Math.cos(y * fy) +
        (rand() - 0.5) * 3 +
        (p ? p[y * w + x] * amp : 0);
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

const SIZES: [number, number][] = [
  [640, 480],
  [480, 640],
  [600, 600],
  [720, 400],
  [512, 768],
  [800, 560],
  [448, 448],
  [560, 720],
];

describe('正規化座標の鍵 (キャンバス鍵)', () => {
  const pat = grid(5);
  const parts = SIZES.map(([w, h], i) => canvasParts(image(w, h, 10 + i, pat), SIZE, true)!);
  const key = buildCanvasKey('test', 'テスト', 'Google', parts, SIZE, true);

  it('サイズも縦横比も違う画像から 1 つの鍵を作れる (1 枚抜き検証で、どの画像も残りの鍵と一致する)', () => {
    expect(key.count).toBe(SIZES.length);
    expect(Math.min(...key.loo)).toBeGreaterThan(8);
    expect(canvasKeyQuality(key).grade).toBe('good');
  });

  it('鍵に無いサイズ・縦横比の画像でも一致し、「確定」の根拠になる', () => {
    const ev = canvasKeyEvidence(image(900, 520, 50, pat), [key]);
    expect(ev.length).toBe(1);
    expect(ev[0]).toMatchObject({
      id: 'canvasprint-test',
      strength: 'definitive',
      provider: 'Google',
    });
  });

  it('縮小・拡大・縦横比の変更の後でも一致する', () => {
    const src = image(960, 640, 51, pat);
    const resize = (w: number, h: number): Pixels => {
      const data = new Uint8ClampedArray(w * h * 4).fill(255);
      for (let c = 0; c < 3; c++) {
        const plane = Float64Array.from(
          { length: src.width * src.height },
          (_, i) => src.data[i * 4 + c],
        );
        const out = resizePlane(plane, src.width, src.height, w, h);
        for (let i = 0; i < w * h; i++) data[i * 4 + c] = out[i];
      }
      return { width: w, height: h, data };
    };
    for (const [w, h] of [
      [640, 427],
      [1200, 800],
      [700, 640],
    ]) {
      const m = canvasMatch(canvasParts(resize(w, h), SIZE)!.res, key);
      expect(['strong', 'definitive']).toContain(m.level);
      expect(m.orient).toBe(0);
    }
  });

  it('パターンの無い画像・別のパターンの画像では、一致しなかった値だけを参考情報として返す', () => {
    for (const px of [image(640, 480, 60), image(640, 480, 61, grid(6))]) {
      const ev = canvasKeyEvidence(px, [key]);
      expect(ev.map((e) => e.id)).toEqual(['canvasprint-none']);
      expect(ev[0]).toMatchObject({ strength: 'info', direction: 'neutral' });

      expect(ev[0].title).toMatch(/Google -?\d+\.\dσ/);
    }
  });

  it('パターンの無い画像での z は 0 の周りに散らばる', () => {
    const zs = Array.from(
      { length: 24 },
      (_, i) =>
        canvasCorrelation(canvasParts(image(520 + i * 8, 480, 100 + i), SIZE)!.res, key.data, SIZE)
          .z,
    );
    expect(Math.abs(zs.reduce((a, b) => a + b, 0) / zs.length)).toBeLessThan(0.8);
    expect(Math.max(...zs.map(Math.abs))).toBeLessThan(4.5);
  });

  it('左右反転・90° 回転・明暗の反転は、残差を並べ替えて (符号を変えて) 照合する', () => {
    const src = image(640, 480, 52, pat);
    const flipped = canvasMatch(canvasParts(orientPixels(src, 1), SIZE)!.res, key);
    expect(flipped).toMatchObject({ orient: 1, inverted: false });
    expect(['strong', 'definitive']).toContain(flipped.level);
    const turned = canvasKeyEvidence(orientPixels(src, 6), [key]);
    expect(turned[0].title).toContain('90° 回転');
    const neg: Pixels = {
      width: src.width,
      height: src.height,
      data: src.data.map((v, i) => (i % 4 === 3 ? 255 : 255 - v)),
    };
    const inv = canvasMatch(canvasParts(neg, SIZE)!.res, key);
    expect(inv).toMatchObject({ orient: 0, inverted: true });
    expect(canvasKeyEvidence(neg, [key])[0].title).toContain('明暗反転');
  });

  it('切り抜かれて枠がずれた画像は一致しない (正規化座標が変わるため)', () => {
    const src = image(800, 600, 53, pat);
    const w = 640;
    const data = new Uint8ClampedArray(w * 600 * 4);
    for (let y = 0; y < 600; y++)
      data.set(src.data.subarray((y * 800 + 120) * 4, (y * 800 + 120 + w) * 4), y * w * 4);
    expect(canvasKeyEvidence({ width: w, height: 600, data }, [key]).map((e) => e.id)).toEqual([
      'canvasprint-none',
    ]);
  });

  it('輪郭や模様のある画素は鍵に入れない (参照画像の絵柄を鍵に残さない)', () => {
    const px = image(640, 480, 54, pat);

    for (let y = 0; y < 480; y++)
      for (let x = 0; x < 320; x++)
        for (let c = 0; c < 3; c++) px.data[(y * 640 + x) * 4 + c] = (x >> 1) % 2 ? 200 : 60;
    const { flat } = canvasParts(px, SIZE, true)!;
    let left = 0;
    let right = 0;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (x < SIZE / 2 - 8) left += flat[y * SIZE + x];
        else if (x > SIZE / 2 + 8) right += flat[y * SIZE + x];
      }
    }

    expect(left).toBe(0);
    expect(right).toBeGreaterThan(10000);
  });

  it('鍵ファイル (1 画素 4 ビット) に書き出して読み込んでも、照合の値はほとんど変わらない', () => {
    const back = decodeCanvasKey(encodeCanvasKey(key));
    expect(back).toMatchObject({
      id: 'test',
      name: 'テスト',
      provider: 'Google',
      size: SIZE,
      count: SIZES.length,
      builtin: true,
    });
    const res = canvasParts(image(900, 520, 50, pat), SIZE)!.res;
    const a = canvasCorrelation(res, key.data, SIZE).z;
    const b = canvasCorrelation(res, back.data, SIZE).z;
    expect(Math.abs(a - b)).toBeLessThan(0.08 * a);
    expect(() => decodeCanvasKey(new Uint8Array([1, 2, 3]))).toThrow();
    expect(() => decodeCanvasKey(encodeCanvasKey(key).subarray(0, 5000))).toThrow();
  });

  it('参照画像に共通のパターンが無ければ、品質は「使えない」になり、判定に使われない', () => {
    const k = buildCanvasKey(
      'x',
      '無関係',
      '',
      SIZES.map(([w, h], i) => canvasParts(image(w, h, 200 + i), SIZE, true)!),
      SIZE,
    );
    expect(canvasKeyQuality(k).grade).toBe('poor');
    expect(canvasKeyEvidence(image(640, 480, 300, pat), [k])).toEqual([]);
  });

  it('同梱の鍵 (Google / OpenAI) が読み込める', () => {
    for (const [file, id, min] of [
      ['canvas-google-key.bin', 'google', 500],
      ['canvas-imagen4-key.bin', 'imagen4', 150],
      ['canvas-openai-wide-key.bin', 'openai-wide', 150],
      ['canvas-openai-tall-key.bin', 'openai-tall', 150],
    ] as const) {
      const k = decodeCanvasKey(
        new Uint8Array(readFileSync(new URL(`../src/assets/${file}`, import.meta.url))),
      );
      expect(k).toMatchObject({ id, size: CANVAS_SIZE, builtin: true });
      expect(k.count).toBeGreaterThanOrEqual(min);
      expect(canvasKeyQuality(k).grade).toBe('good');
    }
  });
  it('出力サイズごとの鍵 (縦横比を指定した鍵) は、縦横比の合う画像と、その 90° 回転にだけ使う', () => {
    const bound = {
      ...key,
      id: 'bound',
      aspect: [1.47, 1.53] as const,
      generation: 'テスト用の世代',
    };

    const wide = canvasKeyEvidence(image(900, 600, 52, pat), [bound]);
    expect(wide.length).toBe(1);
    expect(wide[0].id).toBe('canvasprint-bound');
    expect(wide[0].title).toContain('テスト用の世代');
    expect(canvasKeyEvidence(image(600, 900, 53, pat), [bound]).length).toBe(1);

    expect(canvasKeyEvidence(image(800, 800, 54, pat), [bound])).toEqual([]);
  });

  it('2025 年の OpenAI の方式の鍵で一致した画像は、OpenAI 製だが SynthID は入っていないと推定する', () => {
    const ev: Evidence[] = [
      {
        id: 'canvasprint-openai25-1x1',
        category: 'watermark',
        title: '',
        detail: '',
        strength: 'definitive',
        direction: 'ai',
        provider: 'OpenAI (ChatGPT / gpt-image)',
      },
    ];
    const { synthid } = attribute(ev, undefined, []);
    expect(synthid.status).toBe('absent');
    expect(synthid.provider).toBe('OpenAI (ChatGPT / gpt-image)');

    expect(attribute([{ ...ev[0], id: 'canvasprint-openai' }], undefined, []).synthid.status).toBe(
      'inferred',
    );

    const mid = attribute([{ ...ev[0], id: 'canvasprint-openai15-2x3' }], undefined, []).synthid;
    expect(mid.status).toBe('absent');
    expect(mid.note).toContain('gpt-image-1.5');
    expect(synthid.note).toContain('2025 年の方式');

    const rend = attribute([{ ...ev[0], id: 'canvasprint-openai2a-1x1' }], undefined, []).synthid;
    expect(rend.status).toBe('unknown');
    expect(rend.provider).toBe('OpenAI (ChatGPT / gpt-image)');
    expect(rend.note).toContain('gpt-image-2');
    expect(
      attribute(
        [
          { ...ev[0], id: 'canvasprint-openai2-1254' },
          { ...ev[0], id: 'canvasprint-openai' },
        ],
        undefined,
        [],
      ).synthid.status,
    ).toBe('inferred');

    const size = attribute([{ ...ev[0], id: 'canvasprint-openai-size' }], undefined, []).synthid;
    expect(size.status).toBe('unknown');
    expect(size.note).toContain('出力サイズごとに決まった固定ノイズ');
    expect(
      attribute(
        [{ ...ev[0], id: 'canvasprint-openai-size', title: '切り抜きの位置を探して照合' }],
        undefined,
        [],
      ).synthid.note,
    ).toContain('切り抜かれた画像では');

    for (const title of [
      '切り抜きの位置と倍率を探して照合',
      '2.0° の回転を戻し、切り抜きの位置を探して照合',
      '2.0° の回転を戻し、切り抜きの位置と倍率を探して照合',
    ]) {
      expect(
        attribute([{ ...ev[0], id: 'canvasprint-openai-size', title }], undefined, []).synthid.note,
      ).toContain('切り抜かれた画像では');
    }

    const im4 = attribute(
      [{ ...ev[0], id: 'canvasprint-imagen4', provider: 'Google (Gemini / Imagen)' }],
      undefined,
      [],
    ).synthid;
    expect(im4).toMatchObject({ status: 'inferred', provider: 'Google (Gemini / Imagen)' });
    expect(im4.note).toContain('Imagen 4');
  });

  it('参照画像の向きで分けた鍵の組: 向きの違う鍵でも一致したときだけ「サイズによらない成分」と判断する', () => {
    const own = grid(9);
    const both = Float64Array.from(pat, (v, i) => v + own[i]);
    const wideRefs = (
      [
        [640, 480],
        [720, 400],
        [800, 560],
        [900, 600],
      ] as const
    ).map(([w, h], i) => canvasParts(image(w, h, 400 + i, both, 0.5), SIZE, true)!);
    const tallRefs = (
      [
        [480, 640],
        [512, 768],
        [560, 720],
        [600, 900],
      ] as const
    ).map(([w, h], i) => canvasParts(image(w, h, 420 + i, pat), SIZE, true)!);
    const wide = {
      ...buildCanvasKey('fam-wide', '横', 'OpenAI', wideRefs, SIZE, true),
      family: 'fam',
      refs: 'wide' as const,
    };
    const tall = {
      ...buildCanvasKey('fam-tall', '縦', 'OpenAI', tallRefs, SIZE, true),
      family: 'fam',
      refs: 'tall' as const,
    };
    const marks = (px: Pixels) =>
      canvasKeyEvidence(px, [wide, tall]).filter((e) => e.category === 'watermark');

    const cross = marks(image(960, 640, 440, both, 0.5));
    expect(cross.length).toBe(1);
    expect(cross[0].id).toBe('canvasprint-fam');
    expect(cross[0].detail).toContain('向きの違う参照だけから作った鍵');
    expect(cross[0].detail).toContain('出力サイズによらない成分があると判断しました');

    const size = marks(image(960, 640, 441, own));
    expect(size.length).toBe(1);
    expect(size[0].id).toBe('canvasprint-fam-size');
    expect(size[0].title).toContain('出力サイズごとの固定ノイズ');
    expect(size[0].detail).toContain('片方の鍵とだけ一致しました');

    expect(marks(orientPixels(image(960, 640, 441, own), 5)).map((e) => e.id)).toEqual([
      'canvasprint-fam-size',
    ]);
    expect(marks(orientPixels(image(960, 640, 440, both, 0.5), 5)).map((e) => e.id)).toEqual([
      'canvasprint-fam',
    ]);

    expect(marks(image(600, 900, 442, pat)).map((e) => e.id)).toEqual(['canvasprint-fam']);

    expect(marks(image(960, 640, 443))).toEqual([]);
  });

  it('同じ生成元の鍵のまとまり (group) は、最も強く一致した鍵だけを根拠にする', () => {
    const extra = grid(13);
    const mixed = Float64Array.from(pat, (v, i) => 0.6 * v + extra[i]);
    const refs = SIZES.map(([w, h], i) =>
      canvasParts(image(w, h, 500 + i, mixed, 0.6), SIZE, true)!,
    );
    const plainA = { ...key, id: 'grp-a' };
    const plainB = {
      ...buildCanvasKey('grp-b', 'B', 'Google', refs, SIZE, true),
      nature: 'テスト用の説明。',
    };
    const a = { ...plainA, group: 'g' };
    const b = { ...plainB, group: 'g' };
    const marks = (px: Pixels, keys: CanvasKey[] = [a, b]) =>
      canvasKeyEvidence(px, keys).filter((e) => e.category === 'watermark');
    const px = image(900, 520, 520, mixed, 0.6);

    expect(
      marks(px, [plainA, plainB])
        .map((e) => e.id)
        .sort(),
    ).toEqual(['canvasprint-grp-a', 'canvasprint-grp-b']);

    const only = marks(px);
    expect(only.map((e) => e.id)).toEqual(['canvasprint-grp-b']);
    expect(only[0].detail).toContain('テスト用の説明。');

    expect(marks(image(900, 520, 521, pat)).map((e) => e.id)).toEqual(['canvasprint-grp-a']);

    expect(marks(image(900, 520, 522))).toEqual([]);
  });

  it('同梱の鍵: 2026 年の OpenAI の鍵は横長・縦長の 2 本、gpt-image-1.5 と gpt-image-2 の出力サイズごとの鍵が 5 本ある', () => {
    const load = (file: string) =>
      decodeCanvasKey(
        new Uint8Array(readFileSync(new URL(`../src/assets/${file}`, import.meta.url))),
      );
    for (const [file, id] of [
      ['canvas-openai15-1x1-key.bin', 'openai15-1x1'],
      ['canvas-openai15-2x3-key.bin', 'openai15-2x3'],
      ['canvas-openai15-3x2-key.bin', 'openai15-3x2'],
      ['canvas-openai2-1254-key.bin', 'openai2-1254'],
      ['canvas-openai2a-1x1-key.bin', 'openai2a-1x1'],
    ] as const) {
      const k = load(file);
      expect(k).toMatchObject({ id, size: 1024, provider: 'OpenAI (ChatGPT / gpt-image)' });
      expect(k.count).toBeGreaterThanOrEqual(30);
      expect(canvasKeyQuality(k).grade).toBe('good');
    }
  });

  it(
    '大きさの候補 (lockSizes) を持つ鍵は、拡大縮小なしの切り抜きを、位置を探して照合する',
    { timeout: 60_000 },
    () => {
      const full = image(800, 600, 77, pat, 1.2);
      const cut: Pixels = { width: 520, height: 400, data: new Uint8ClampedArray(520 * 400 * 4) };
      for (let y = 0; y < 400; y++)
        cut.data.set(
          full.data.subarray(((y + 77) * 800 + 123) * 4, ((y + 77) * 800 + 123 + 520) * 4),
          y * 520 * 4,
        );

      expect(canvasKeyEvidence(cut, [key]).some((e) => e.category === 'watermark')).toBe(false);
      const sized = {
        ...key,
        lockSizes: [
          [640, 640],
          [800, 600],
        ] as const,
      };
      const [e] = canvasKeyEvidence(cut, [sized]).filter((x) => x.category === 'watermark');
      expect(e.id).toBe('canvasprint-test');
      expect(e.title).toContain('切り抜きの位置を探して照合');
      expect(e.detail).toContain('元の画像の大きさを 800×600');
      expect(e.raw).toContain('位置 (123, 77)');

      const plain = image(520, 400, 78);
      expect(canvasKeyEvidence(plain, [sized]).some((x) => x.category === 'watermark')).toBe(false);
    },
  );
});
