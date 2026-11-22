import { describe, expect, it } from 'vitest';
import { analyzeImage } from '../src/core/analyze';
import { isLossless, parseContainer } from '../src/core/containers';
import { attribute } from '../src/core/provider';
import type { Evidence, Pixels } from '../src/core/types';
import { decide } from '../src/core/verdict';
import {
  ORIENT_MARGIN,
  VAE_LEVELS,
  matchVaeFamilies,
  scoreVaeTiles,
  vaeLevels,
  vaeTileEvidence,
  vaeTiles,
} from '../src/core/vaetile';
import { VAE_FAMILIES, VAE_NULL } from '../src/core/vaetiledata';
import { cat, enc, photoLike, png, rng } from './helpers';

function withTile(
  base: Pixels,
  tiles: readonly (readonly number[])[],
  amp = 0.35,
  seed = 9,
): Pixels {
  const { width: w, height: h } = base;
  const data = new Uint8ClampedArray(base.data);
  const r = rng(seed);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = (y % 8) * 8 + (x % 8);
      const Y = tiles[0][k] * 8 * amp;
      const Cb = tiles[1][k] * 8 * amp;
      const Cr = tiles[2][k] * 8 * amp;
      const add = [Y + 1.402 * Cr, Y - 0.344 * Cb - 0.714 * Cr, Y + 1.772 * Cb];
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = Math.floor(base.data[i + c] + add[c] + r());
    }
  }
  return { width: w, height: h, data };
}

function crop(px: Pixels, x0: number, y0: number, w: number, h: number): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    data.set(
      px.data.subarray(((y + y0) * px.width + x0) * 4, ((y + y0) * px.width + x0 + w) * 4),
      y * w * 4,
    );
  return { width: w, height: h, data };
}

function flipX(px: Pixels): Pixels {
  const { width: w, height: h } = px;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      data.set(
        px.data.subarray((y * w + (w - 1 - x)) * 4, (y * w + (w - 1 - x)) * 4 + 4),
        (y * w + x) * 4,
      );
  return { width: w, height: h, data };
}

function rot90(px: Pixels): Pixels {
  const { width: w, height: h } = px;
  const data = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      data.set(px.data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (x * h + (h - 1 - y)) * 4);
  return { width: h, height: w, data };
}

const family = (key: string) => VAE_FAMILIES.find((f) => f.key === key)!;

describe('復号器の指紋 (8×8 タイル)', () => {
  it('同梱の系統は、互いに取り違えない形をしている', () => {
    expect(VAE_FAMILIES.map((f) => f.key)).toEqual([
      'flux1',
      'flux2',
      'sd1',
      'ftmse',
      'anime2',
      'sd3',
      'mj',
      'niji6',
      'seedream',
    ]);
    for (const f of VAE_FAMILIES) {
      expect(f.tiles).toHaveLength(3);
      for (const t of f.tiles) expect(t).toHaveLength(64);
      for (const g of VAE_FAMILIES) {
        if (f === g) continue;

        const s = scoreVaeTiles(
          g.tiles.map((t) => Float64Array.from(t)) as never,
          f.tiles,
          8,
          false,
          f.lumaOnly,
        );
        expect(s.score, `${g.key} → ${f.key}`).toBeLessThan(vaeLevels(f).moderate);
      }
    }

    expect(VAE_NULL.count).toBeGreaterThan(4000);
    expect(VAE_LEVELS.moderate - VAE_NULL.max).toBeGreaterThanOrEqual(0.05);

    const sd = family('seedream');
    expect(sd.lumaOnly).toBe(true);
    expect(sd.nullCount).toBeGreaterThan(7000);
    expect(vaeLevels(sd).moderate - sd.nullMax!).toBeGreaterThanOrEqual(0.05);
    expect(vaeLevels(family('flux1'))).toEqual(VAE_LEVELS);
  });

  it('指紋を足した画像から、その系統を特定する', () => {
    for (const f of VAE_FAMILIES) {
      const px = withTile(photoLike(640, 512, 3, 2), f.tiles, f.lumaOnly ? 1.2 : 0.35);
      const m = matchVaeFamilies(vaeTiles(px)!.tiles)!;
      expect(m.family.key, f.key).toBe(f.key);
      expect(m.level, f.key).toBe('strong');
      expect([m.dx, m.dy, m.orientation]).toEqual([0, 0, 0]);
      const [e] = vaeTileEvidence(px, true);
      expect(e.id).toBe(`vaetile-${f.key}`);
      expect(e.strength).toBe('strong');
      expect(e.provider).toBe(f.provider);
    }
  });

  it('版による違いのあるタイル (variants) も、同じ系統として特定する', () => {
    const f = family('mj');
    expect(f.variants).toHaveLength(2);
    for (const v of f.variants!) {
      expect(v).toHaveLength(3);
      for (const t of v) expect(t).toHaveLength(64);

      for (const g of VAE_FAMILIES) {
        if (g === f) continue;
        const s = scoreVaeTiles(
          g.tiles.map((t) => Float64Array.from(t)) as never,
          v,
          8,
          false,
          false,
        );
        expect(s.score, g.key).toBeLessThan(VAE_LEVELS.moderate);
      }
      const px = withTile(photoLike(640, 512, 13, 2), v);
      const m = matchVaeFamilies(vaeTiles(px)!.tiles)!;
      expect(m.family.key).toBe('mj');
      expect(m.level).toBe('strong');
      expect(vaeTileEvidence(px, true)[0].id).toBe('vaetile-mj');
    }

    expect(family('flux1').variants).toBeUndefined();
  });

  it('切り抜かれて升目がずれていても特定でき、ずれを報告する', () => {
    const f = family('flux1');
    const px = crop(withTile(photoLike(720, 600, 5, 2), f.tiles), 3, 5, 640, 512);
    const m = matchVaeFamilies(vaeTiles(px)!.tiles)!;
    expect(m.family.key).toBe('flux1');
    expect(m.level).toBe('strong');
    expect([m.dx, m.dy]).toEqual([3, 5]);
    expect(vaeTileEvidence(px, true)[0].detail).toContain('横 3・縦 5 ピクセルずれている');
  });

  it('左右反転・90° 回転された画像は、向きを変えて照合する', () => {
    const f = family('mj');
    const src = withTile(photoLike(640, 512, 7, 2), f.tiles, 0.5);
    for (const [name, px] of [
      ['左右反転', flipX(src)],
      ['90° 回転', rot90(src)],
    ] as const) {
      const m = matchVaeFamilies(vaeTiles(px)!.tiles)!;
      expect(m.family.key, name).toBe('mj');
      expect(m.orientation, name).not.toBe(0);
      expect(m.score, name).toBeGreaterThanOrEqual(VAE_LEVELS.strong + ORIENT_MARGIN);
      expect(vaeTileEvidence(px, true)[0].detail, name).toContain('向きで一致しました');
    }
  });

  it('指紋の無い画像・でたらめな 8px 周期のパターンには反応しない', () => {
    expect(vaeTileEvidence(photoLike(640, 512, 11, 2), true)).toEqual([]);
    const r = rng(21);
    for (let n = 0; n < 6; n++) {
      const fake = [0, 1, 2].map(() => {
        const t = Array.from({ length: 64 }, () => r() - 0.5);
        const s = Math.hypot(...t);
        return t.map((v) => v / s);
      });
      const px = withTile(photoLike(640, 512, 30 + n, 2), fake, 0.6, 40 + n);
      expect(vaeTileEvidence(px, true), `fake ${n}`).toEqual([]);
      const m = matchVaeFamilies(vaeTiles(px)!.tiles)!;
      expect(m.level).toBe('none');
    }
  });

  it('Google の固定パターンと、別の系統の復号器の指紋の両方があるときは、両方を伝え、SynthID は判定不能にする', () => {
    const flux = family('flux2');
    const ev: Evidence[] = [
      {
        id: 'canvasprint-google',
        category: 'watermark',
        title: '',
        detail: '',
        strength: 'definitive',
        direction: 'ai',
        provider: 'Google (Gemini / Imagen)',
      },
      {
        id: 'vaetile-flux2',
        category: 'watermark',
        title: '',
        detail: '',
        strength: 'strong',
        direction: 'ai',
        provider: flux.provider,
      },
    ];
    const v = decide(ev);
    expect(v.level).toBe('ai-certain');
    expect(v.label).toBe('Google の生成画像を FLUX.2 系のモデル で加工した画像とみられます');
    expect(v.source).toContain('Google');
    expect(v.source).toContain('FLUX.2');
    const s = attribute(ev, undefined, []).synthid;
    expect(s.status).toBe('unknown');
    expect(s.note).toContain('別の生成 AI で編集した画像');
    expect(s.note).toContain('FLUX.2');

    expect(decide([ev[0]]).label).toBe('Google で作成されています');
    expect(attribute([ev[0]], undefined, []).synthid.status).toBe('inferred');
    expect(decide([ev[1]]).label).toBe('FLUX.2 系のモデル で作成された可能性が高い');

    const oa: Evidence = {
      id: 'canvasprint-openai15-1x1',
      category: 'watermark',
      title: '',
      detail: '',
      strength: 'definitive',
      direction: 'ai',
      provider: 'OpenAI (ChatGPT / gpt-image)',
    };
    expect(decide([ev[0], oa]).label).toBe('Google の生成画像を OpenAI で加工した画像とみられます');
    expect(attribute([ev[0], oa], undefined, []).synthid.status).toBe('unknown');

    const n: Evidence = { ...oa, id: 'canvasprint-openai' };
    const sq: Evidence = { ...oa, id: 'canvasprint-openai2-1254' };
    expect(decide([sq, n]).label).toBe('OpenAI で作成されています');
    expect(attribute([sq, n], undefined, []).synthid.status).toBe('inferred');
  });

  it('非可逆圧縮の形式や、小さすぎる画像は調べない', () => {
    const px = withTile(photoLike(640, 512, 3, 2), family('sd1').tiles);
    expect(vaeTileEvidence(px, false)).toEqual([]);

    expect(vaeTileEvidence(px, false, true)).toEqual([]);
    expect(vaeTiles(photoLike(200, 200, 1))).toBeUndefined();
  });

  it('輝度だけで照合する系統 (Seedream) は、JPEG のファイルでも調べ、色差の模様には左右されない', async () => {
    const sd = family('seedream');
    const px = withTile(photoLike(640, 512, 3, 2), sd.tiles, 1.2);
    const [e] = vaeTileEvidence(px, false, true);
    expect(e.id).toBe('vaetile-seedream');
    expect(e.strength).toBe('strong');
    expect(e.title).toContain('輝度の一致度');
    expect(e.provider).toBe('ByteDance (Seedream / 即梦)');

    expect(vaeTileEvidence(px, false, false)).toEqual([]);

    const r = rng(77);
    const chroma = [
      Array.from({ length: 64 }, () => 0),
      Array.from({ length: 64 }, () => r() - 0.5),
      Array.from({ length: 64 }, () => r() - 0.5),
    ];
    expect(vaeTileEvidence(withTile(photoLike(640, 512, 4, 2), chroma, 1.5), false, true)).toEqual(
      [],
    );

    const cut = crop(withTile(photoLike(720, 600, 5, 2), sd.tiles, 1.2), 5, 2, 640, 512);
    const m = matchVaeFamilies(vaeTiles(cut)!.tiles)!;
    expect([m.family.key, m.dx, m.dy]).toEqual(['seedream', 5, 2]);

    const res = await analyzeImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), px);
    expect(res.evidence.some((x) => x.id === 'vaetile-seedream')).toBe(true);
    expect(res.verdict.level).toBe('ai-likely');
    expect(res.verdict.source).toBe('ByteDance (Seedream / 即梦)');
    expect(res.synthid.status).toBe('unknown');
    expect(res.synthid.note).toContain('Seedream');
  });

  it('無劣化の形式かどうかを、ファイルの中身から判定する', async () => {
    expect(isLossless(await parseContainer(png([])))).toBe(true);
    const webp = (chunk: string) =>
      cat(enc('RIFF'), [0, 0, 0, 0], enc('WEBP'), enc(chunk), [4, 0, 0, 0], [0, 0, 0, 0]);
    expect(isLossless(await parseContainer(webp('VP8L')))).toBe(true);
    expect(isLossless(await parseContainer(webp('VP8 ')))).toBe(false);
    expect(isLossless(await parseContainer(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])))).toBe(false);
  });

  it('解析全体では「〜で作成された可能性が高い」になり、SynthID は入っていないと案内する', async () => {
    const f = family('flux1');
    const px = withTile(photoLike(640, 512, 3, 2), f.tiles);
    const r = await analyzeImage(png([], 640, 512), px);
    const e = r.evidence.find((x) => x.id === 'vaetile-flux1')!;
    expect(e.strength).toBe('strong');
    expect(r.verdict.level).toBe('ai-likely');
    expect(r.verdict.label).toBe('FLUX.1 系のモデル で作成された可能性が高い');
    expect(r.verdict.source).toBe(f.provider);
    expect(r.synthid.status).toBe('unknown');
    expect(r.synthid.note).toContain('SynthID は入っていないと考えられます');

    const jpeg = await analyzeImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), px);
    expect(jpeg.evidence.some((x) => x.id.startsWith('vaetile-'))).toBe(false);
  });
});
