import { describe, expect, it } from 'vitest';
import {
  type AnalysisPart,
  type StepGroup,
  analyzeImage,
  analyzePart,
  finalizeAnalysis,
  wantsDeep,
} from '../src/core/analyze';
import { KNOWN_WATERMARKS, encodeDwtDct } from '../src/core/dwtdct';
import type { Evidence, Pixels } from '../src/core/types';
import { cat, enc, png, pngChunk } from './helpers';

function scene(w: number, h: number, seed: number): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  let s = seed;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const base = 120 + 50 * Math.sin(x / 41) * Math.cos(y / 57);
      const i = (y * w + x) * 4;
      data[i] = base + 16 * rnd();
      data[i + 1] = base * 0.9 + 16 * rnd();
      data[i + 2] = base * 0.8 + 30 + 16 * rnd();
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

describe('解析を分けて実行する (画面側では 3 つの Worker に分ける)', () => {
  const groups: StepGroup[][] = [['file'], ['openai'], ['keys']];

  it('分けて実行してまとめた結果は、まとめて実行した結果と同じ (根拠の並びも同じ)', async () => {
    const src = scene(512, 512, 7);
    const px: Pixels = {
      width: 512,
      height: 512,
      data: encodeDwtDct(src, KNOWN_WATERMARKS[0].bits).data,
    };
    const text =
      'a cat\nNegative prompt: blurry\nSteps: 20, Sampler: Euler a, CFG scale: 7, Seed: 1';
    const bytes = png([pngChunk('tEXt', cat(enc('parameters'), [0], enc(text)))]);
    const options = { fileName: 'ComfyUI_00012_.png' };
    const whole = await analyzeImage(bytes, px, options);
    const parts = [];

    for (const g of groups) parts.push(structuredClone(await analyzePart(bytes, px, options, g)));
    const merged = finalizeAnalysis(parts, 0);
    expect(whole.evidence.length).toBeGreaterThan(2);
    expect(merged.evidence).toEqual(whole.evidence);
    expect(merged.verdict).toEqual(whole.verdict);
    expect(merged.synthid).toEqual(whole.synthid);
    expect(merged.metadata).toEqual(whole.metadata);
    expect(merged.localMap).toEqual(whole.localMap);
    expect(merged.spectrum?.size).toBe(whole.spectrum?.size);
    expect([merged.format, merged.width, merged.height, merged.fileSize]).toEqual([
      whole.format,
      whole.width,
      whole.height,
      whole.fileSize,
    ]);
  }, 120000);

  it('画素が無いとき (デコードできなかったとき) も、ファイルの情報だけでまとめられる', async () => {
    const bytes = png([]);
    const parts = [];
    for (const g of groups) parts.push(await analyzePart(bytes, undefined, {}, g));
    const merged = finalizeAnalysis(parts, 0);
    expect(merged.verdict.label).toBe((await analyzeImage(bytes)).verdict.label);
    expect(parts[1].chunks).toEqual([]);
    expect(parts[2].chunks).toEqual([]);
  });

  it('ファイルの解析結果が無ければまとめられない', () => {
    expect(() => finalizeAnalysis([{ chunks: [] }], 0)).toThrow();
  });
  it('徹底検査の結果を合わせてまとめ直す: 一致したら、ふつうの照合の「一致しませんでした」と同じ鍵の「弱い一致」を外す', async () => {
    const base = await analyzePart(png([]), undefined, {}, ['file']);
    base.base = { ...base.base!, width: 800, height: 600 };
    const ev = (
      id: string,
      category: Evidence['category'],
      strength: Evidence['strength'],
    ): Evidence => ({
      id,
      category,
      title: id,
      detail: '',
      strength,
      direction: category === 'watermark' ? 'ai' : 'neutral',
      ...(category === 'watermark' ? { provider: 'Google' } : {}),
    });
    const keys: AnalysisPart = {
      chunks: [
        {
          step: 5,
          evidence: [
            ev('canvasprint-none', 'statistical', 'info'),
            ev('canvasprint-google-hint', 'statistical', 'weak'),
            ev('canvasprint-openai-hint', 'statistical', 'weak'),
          ],
        },
      ],
    };
    const before = finalizeAnalysis([base, keys], 0);

    expect(wantsDeep(before)).toBe(true);
    expect(before.evidence.map((e) => e.id)).toContain('canvasprint-none');

    const none: AnalysisPart = {
      chunks: [{ step: 5.2, evidence: [ev('canvasprint-deep-none', 'statistical', 'info')] }],
    };
    const same = finalizeAnalysis([base, keys, none], 0);
    expect(same.evidence.map((e) => e.id)).toEqual(
      expect.arrayContaining([
        'canvasprint-none',
        'canvasprint-google-hint',
        'canvasprint-deep-none',
      ]),
    );
    expect(same.verdict.label).toBe(before.verdict.label);

    const hit: AnalysisPart = {
      chunks: [{ step: 5.2, evidence: [ev('canvasprint-google', 'watermark', 'definitive')] }],
    };
    const after = finalizeAnalysis([base, keys, hit], 0);
    const ids = after.evidence.map((e) => e.id);
    expect(ids).toContain('canvasprint-google');
    expect(ids).not.toContain('canvasprint-none');
    expect(ids).not.toContain('canvasprint-google-hint');
    expect(ids).toContain('canvasprint-openai-hint');
    expect(after.verdict.level).toBe('ai-certain');
    expect(wantsDeep(after)).toBe(false);

    expect(keys.chunks[0].evidence).toHaveLength(3);
  });
});
