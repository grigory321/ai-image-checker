import { afterEach, describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
  KNOWN_WATERMARKS,
  balancedMatch,
  blockBits,
  dwtDctEvidence,
  encodeDwtDct,
} from '../src/core/dwtdct';
import {
  candidates2K,
  googleTileEvidence,
  googleTileMatch,
  googleTileMeasure,
  is2K,
} from '../src/core/googletile';
import { PhaseTest, chance, oneIn, searchTail, upperTail } from '../src/core/phasetest';
import { OAI_PHASE } from '../src/core/oaiphasedata';
import { GOO_PATTERN } from '../src/core/goophasedata';
import {
  openaiTemplate,
  openaiTile,
  openaiTileEvidence,
  orientPixels,
} from '../src/core/openaitile';
import { flatFraction } from '../src/core/processing';
import { latticeCorrelation, latticeEvidence } from '../src/core/lattice';
import { findPeaks, spectralEvidence } from '../src/core/spectral';
import { readStealthInfo } from '../src/core/stealth';
import { hasDalleBar, matchSparkle, sparkleLevel, visibleEvidence } from '../src/core/visible';
import type { Pixels } from '../src/core/types';
import { enc, photoLike, rng } from './helpers';

afterEach(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

describe('invisible-watermark (dwtDct)', () => {
  for (const k of KNOWN_WATERMARKS) {
    it(`${k.name} の透かしを復号できる`, () => {
      const marked = encodeDwtDct(photoLike(512, 448, 3), k.bits);
      expect(balancedMatch(blockBits(marked), k.bits)).toBeGreaterThan(0.72);
      const ev = dwtDctEvidence(marked);
      expect(ev[0].id).toBe('dwtdct-known');
      expect(ev[0].title).toContain(k.name);
    });
  }

  for (const k of KNOWN_WATERMARKS) {
    it(`dwtDctSvd 方式: ${k.name}`, () => {
      const marked = encodeDwtDct(photoLike(512, 448, 3), k.bits, 'dwtDctSvd');
      expect(balancedMatch(blockBits(marked, 'dwtDctSvd'), k.bits)).toBeGreaterThan(0.72);
      const ev = dwtDctEvidence(marked);
      expect(ev.map((e) => e.id)).toEqual(['dwtdctsvd-known']);
      expect(ev[0].title).toContain(k.name);
    });
  }

  it('透かしによる画素の変化は小さい', () => {
    const src = photoLike(256, 256, 4);
    const marked = encodeDwtDct(src, KNOWN_WATERMARKS[0].bits);
    let max = 0;
    for (let i = 0; i < src.data.length; i++)
      max = Math.max(max, Math.abs(src.data[i] - marked.data[i]));
    expect(max).toBeLessThan(48);
  });

  it('未知のペイロードは「未知の透かし」として報告', () => {
    const bits = [...enc('test')].flatMap((b) =>
      Array.from({ length: 8 }, (_, k) => (b >> (7 - k)) & 1),
    );
    const ev = dwtDctEvidence(encodeDwtDct(photoLike(640, 512, 5), bits));
    expect(ev[0].id).toBe('dwtdct-unknown');
    expect(ev[0].raw).toContain('"test"');
  });

  it('透かしの無い画像・ノイズ・ベタ塗りは誤検出しない', () => {
    for (let seed = 10; seed < 50; seed++)
      expect(dwtDctEvidence(photoLike(320, 320, seed, [0, 1, 3, 8, 20][seed % 5]))).toEqual([]);
    const flat: Pixels = {
      width: 300,
      height: 300,
      data: new Uint8ClampedArray(300 * 300 * 4).fill(200),
    };
    expect(dwtDctEvidence(flat)).toEqual([]);
  });
});

describe('ステルス PNG info', () => {
  const embed = (sig: string, payload: Uint8Array, mode: 'alpha' | 'rgb'): Pixels => {
    const px = photoLike(96, 80, 6);
    const bytes = [
      ...enc(sig),
      ...[24, 16, 8, 0].map((s) => ((payload.length * 8) >>> s) & 255),
      ...payload,
    ];
    const bits = bytes.flatMap((b) => Array.from({ length: 8 }, (_, k) => (b >> (7 - k)) & 1));
    bits.forEach((bit, n) => {
      const p = mode === 'alpha' ? n : Math.floor(n / 3);
      const ch = mode === 'alpha' ? 3 : n % 3;
      const i = ((p % px.height) * px.width + Math.floor(p / px.height)) * 4 + ch;
      px.data[i] = (px.data[i] & 0xfe) | bit;
    });
    return px;
  };
  const text = '1girl, masterpiece\nSteps: 28, Sampler: k_euler';

  it('アルファ LSB (gzip 圧縮)', async () => {
    const r = await readStealthInfo(embed('stealth_pngcomp', gzipSync(enc(text)), 'alpha'));
    expect(r).toEqual({ mode: 'stealth_pngcomp', text });
  });
  it('RGB LSB (非圧縮)', async () => {
    const r = await readStealthInfo(embed('stealth_rgbinfo', enc(text), 'rgb'));
    expect(r?.text).toBe(text);
  });
  it('埋め込みが無ければ undefined', async () => {
    expect(await readStealthInfo(photoLike(96, 80, 7))).toBeUndefined();
  });
});

describe('スペクトル解析', () => {
  const noise = (n: number, seed: number, add?: (x: number, y: number) => number): Pixels => {
    const r = rng(seed);
    const data = new Uint8ClampedArray(n * n * 4);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = 128 + (r() - 0.5) * 30 + (add?.(x, y) ?? 0);
        data.set([v, v, v, 255], (y * n + x) * 4);
      }
    }
    return { width: n, height: n, data };
  };

  it('ノイズだけならピークなし', () => {
    const r = spectralEvidence(noise(256, 1), true);
    expect(r.evidence).toEqual([]);
    expect(r.view?.size).toBe(256);
  });

  it('埋め込まれた周期パターンを孤立ピークとして検出', () => {
    const waves: [number, number][] = [
      [37, 51],
      [61, 23],
      [90, 77],
      [45, 101],
    ];
    const px = noise(256, 2, (x, y) =>
      waves.reduce((s, [fx, fy]) => s + 3 * Math.cos((2 * Math.PI * (fx * x + fy * y)) / 256), 0),
    );
    const r = spectralEvidence(px, true);
    expect(r.evidence.map((e) => e.id)).toContain('spec-peaks');
  });

  it('8px グリッドは別扱い (可逆形式のみ弱い兆候)', () => {
    const grid = (x: number, y: number) =>
      (x % 8 === 0 ? 8 : 0) + (y % 8 === 0 ? 8 : 0) + (x % 8 === 0 && y % 8 === 0 ? 24 : 0);
    expect(
      spectralEvidence(noise(256, 3, grid), true).evidence.find((e) => e.id === 'spec-grid')
        ?.direction,
    ).toBe('ai');
    expect(
      spectralEvidence(noise(256, 3, grid), false).evidence.find((e) => e.id === 'spec-grid')
        ?.direction,
    ).toBe('neutral');
  });

  it('findPeaks は閾値未満を拾わない', () => {
    const n = 64;
    const p = new Float64Array(n * n).fill(1);
    p[20 * n + 13] = 10;
    expect(findPeaks(p, n).offGrid).toEqual([]);
    p[20 * n + 13] = 100;
    const [pk] = findPeaks(p, n).offGrid;
    expect([pk.fx, pk.fy, Math.round(pk.ratio)]).toEqual([13, 20, 100]);
  });
});

describe('16px 格子成分', () => {
  const withPattern = (period: number, amp: number): Pixels => {
    const px = photoLike(512, 448, 21, 6);
    const r = rng(5);
    const tile = Float64Array.from({ length: period * period }, () => (r() - 0.5) * 2 * amp);
    for (let y = 0; y < px.height; y++) {
      for (let x = 0; x < px.width; x++) {
        const i = (y * px.width + x) * 4;
        for (let c = 0; c < 3; c++)
          px.data[i + c] = px.data[i + c] + tile[(y % period) * period + (x % period)];
      }
    }
    return px;
  };

  it('固定の 16px タイルパターンを検出', () => {
    expect(latticeCorrelation(withPattern(16, 2))).toBeGreaterThan(0.8);
    expect(latticeEvidence(withPattern(16, 2)).map((e) => e.id)).toEqual(['lattice-16']);
  });
  it('8px 周期だけ (JPEG ブロック相当) やパターン無しでは出ない', () => {
    expect(latticeEvidence(withPattern(8, 3))).toEqual([]);
    for (let seed = 60; seed < 70; seed++)
      expect(Math.abs(latticeCorrelation(photoLike(448, 448, seed, 8)) ?? 1)).toBeLessThan(0.4);
  });
  it('小さすぎる画像は対象外', () => {
    expect(latticeCorrelation(photoLike(200, 200, 1))).toBeUndefined();
  });
});

describe('OpenAI のタイル照合 (切り抜き・局所)', () => {
  const stamp = (
    px: Pixels,
    amp: number,
    x0 = 0,
    y0 = 0,
    x1 = px.width,
    y1 = px.height,
    shiftX = 0,
    shiftY = 0,
  ): Pixels => {
    const tpl = openaiTemplate();
    const dither = rng(99);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * px.width + x) * 4;

        for (let c = 0; c < 3; c++)
          px.data[i + c] =
            px.data[i + c] +
            (dither() - 0.5) +
            amp * tpl[((y + shiftY) % 16) * 16 + ((x + shiftX) % 16)];
      }
    }
    return px;
  };
  const crop = (src: Pixels, dx: number, dy: number): Pixels => {
    const w = src.width - dx;
    const h = src.height - dy;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      data.set(
        src.data.subarray(((y + dy) * src.width + dx) * 4, ((y + dy) * src.width + dx + w) * 4),
        y * w * 4,
      );
    return { width: w, height: h, data };
  };

  it('画像全体にパターンがあれば全ブロックで一致', () => {
    const r = openaiTile(stamp(photoLike(768, 768, 51, 1.5), 6))!;
    expect(r.whole?.cropped).toBe(false);
    expect(r.whole!.corr2).toBeGreaterThan(0.6);
    expect(r.hits).toBe(9);
    expect(openaiTileEvidence(stamp(photoLike(768, 768, 51, 1.5), 6)).evidence[0]).toMatchObject({
      id: 'gridprint-openai',
      strength: 'definitive',
    });
  });

  it('切り抜かれて位置がずれていてもシフト探索で一致', () => {
    const r = openaiTile(crop(stamp(photoLike(800, 800, 52, 1.5), 6), 37, 23))!;
    expect(r.whole?.cropped).toBe(true);
    expect(r.whole!.corr2).toBeGreaterThan(0.6);
  });

  it('左右反転・90° 回転された画像は、向きを戻して一致させる', () => {
    const src = stamp(photoLike(768, 640, 54, 1.5), 6);
    const flipped = openaiTile(orientPixels(src, 1))!;
    expect(flipped.orient).toBe(1);
    expect(flipped.whole?.cropped).toBe(false);
    expect(flipped.whole!.corr2).toBeGreaterThan(0.6);
    const ev = openaiTileEvidence(orientPixels(src, 1)).evidence[0];
    expect(ev).toMatchObject({
      id: 'gridprint-openai',
      provider: 'OpenAI (ChatGPT / gpt-image / DALL·E)',
    });
    expect(ev.title).toContain('左右反転');
    expect(ev.detail).toContain('左右反転されたものとして');

    const turned = openaiTile(orientPixels(src, 5))!;
    expect([5, 6]).toContain(turned.orient);
    expect(turned.whole).toBeDefined();
    expect(openaiTile(orientPixels(src, 3))!.orient).toBe(3);

    const both = openaiTile(orientPixels(crop(stamp(photoLike(800, 800, 52, 1.5), 6), 37, 23), 2))!;
    expect(both.orient).toBe(2);
    expect(both.whole?.cropped).toBe(true);

    expect(openaiTile(src)!.orient).toBeUndefined();
  });

  it('一部の領域だけにパターンがある合成画像を見つける', () => {
    const px = stamp(photoLike(1024, 768, 53, 1.5), 6, 512, 0, 1024, 768, 5, 9);
    const { evidence, map } = openaiTileEvidence(px);
    expect(evidence[0].id).toBe('gridprint-openai-partial');
    expect(evidence[0].direction).toBe('ai-edit');
    const right = map!.flags.filter((f, i) => f && i % map!.cols >= 2).length;
    const left = map!.flags.filter((f, i) => f && i % map!.cols < 2).length;
    expect(right).toBe(6);
    expect(left).toBe(0);
  });

  it('パターンの無い画像では何も出ない', () => {
    for (let seed = 90; seed < 96; seed++)
      expect(openaiTileEvidence(photoLike(768, 640, seed, 8)).evidence).toEqual([]);
  });

  it('少数の強い成分だけが一致しても一致としない (他社モデルの格子ノイズや縞模様を OpenAI と誤認しない)', () => {
    const tpl = openaiTemplate();
    const keep = (a: number, b: number) =>
      (a % 8 === 0 && b % 8 === 0) || (a % 4 === 0 && b % 4 === 0 && (a + b) % 16 === 0);
    const part = new Float64Array(256);
    for (let a = 0; a < 16; a++) {
      for (let b = 0; b < 16; b++) {
        if ((a === 0 && b === 0) || !keep(a, b)) continue;
        let re = 0;
        let im = 0;
        for (let k = 0; k < 256; k++) {
          const ang = (-2 * Math.PI * (a * (k >> 4) + b * (k & 15))) / 16;
          re += tpl[k] * Math.cos(ang);
          im += tpl[k] * Math.sin(ang);
        }
        for (let k = 0; k < 256; k++) {
          const ang = (2 * Math.PI * (a * (k >> 4) + b * (k & 15))) / 16;
          part[k] += (re * Math.cos(ang) - im * Math.sin(ang)) / 256;
        }
      }
    }
    const px = photoLike(768, 768, 57, 1.5);
    const dither = rng(98);
    for (let y = 0; y < 768; y++) {
      for (let x = 0; x < 768; x++)
        for (let c = 0; c < 3; c++)
          px.data[(y * 768 + x) * 4 + c] += dither() - 0.5 + 8 * part[(y % 16) * 16 + (x % 16)];
    }
    const trace: Record<string, number> = {};
    const r = openaiTile(px, trace)!;

    expect(trace['nat.a']).toBeGreaterThan(0.3);
    expect(trace['nat.b']).toBeGreaterThan(0.22);

    expect(Math.max(trace['nat.y'], trace['nat.all'])).toBeLessThan(3.3);
    expect(r.whole).toBeUndefined();
    expect(r.resized).toBeUndefined();
    expect(
      openaiTileEvidence(px).evidence.some(
        (e) => e.id.startsWith('gridprint-openai') && e.strength !== 'weak',
      ),
    ).toBe(false);
  });

  it('切り抜き無しで縮小された画像は、倍率を推定して位置固定で照合する', () => {
    const src = stamp(photoLike(1024, 1024, 58, 1.5), 6);

    const w = 819;
    const data = new Uint8ClampedArray(w * w * 4);
    const f = 1024 / w;
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        const acc = [0, 0, 0];
        let wsum = 0;
        for (let yy = Math.floor(y * f); yy < Math.min(1024, Math.ceil((y + 1) * f)); yy++) {
          const wy = Math.min(yy + 1, (y + 1) * f) - Math.max(yy, y * f);
          for (let xx = Math.floor(x * f); xx < Math.min(1024, Math.ceil((x + 1) * f)); xx++) {
            const wgt = wy * (Math.min(xx + 1, (x + 1) * f) - Math.max(xx, x * f));
            for (let c = 0; c < 3; c++) acc[c] += wgt * src.data[(yy * 1024 + xx) * 4 + c];
            wsum += wgt;
          }
        }
        for (let c = 0; c < 3; c++) data[(y * w + x) * 4 + c] = acc[c] / wsum;
        data[(y * w + x) * 4 + 3] = 255;
      }
    }
    const r = openaiTile({ width: w, height: w, data })!;
    expect(r.whole).toBeUndefined();
    expect(r.resized?.searched).toBe(false);
    expect(r.resized!.sx).toBeCloseTo(w / 1024, 3);
    expect(r.resized!.sigma).toBeGreaterThan(4.7);
    expect(openaiTileEvidence({ width: w, height: w, data }).evidence[0].title).toContain(
      '0.80 倍にリサイズ',
    );
  });

  it('2 倍に拡大 (高画質化) された画像は、元の解像度に戻して照合する', () => {
    const small = stamp(photoLike(512, 448, 54, 1.5), 6);
    const big: Pixels = { width: 1024, height: 896, data: new Uint8ClampedArray(1024 * 896 * 4) };
    for (let y = 0; y < 896; y++)
      for (let x = 0; x < 1024; x++)
        for (let c = 0; c < 4; c++)
          big.data[(y * 1024 + x) * 4 + c] = small.data[((y >> 1) * 512 + (x >> 1)) * 4 + c];
    const r = openaiTile(big)!;
    expect(r.whole?.upscale).toBe(2);
    expect(openaiTileEvidence(big).evidence[0].title).toContain('2 倍に拡大');
  });
});

describe('位相一致検定', () => {
  it('パターンの無いタイルでは標準正規分布に従う (誤判定率を見積もれる)', () => {
    const r = rng(11);
    const vals: number[] = [];
    for (let i = 0; i < 400; i++) {
      const tiles = [0, 1, 2].map(() => Float64Array.from({ length: 256 }, () => r() - 0.5));
      vals.push(
        new PhaseTest({ tiles, sigma: [0.02, 0.02, 0.02], sx: 1, sy: 1 }, [0, 1, 2]).fixed(),
      );
    }
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    expect(Math.abs(mean)).toBeLessThan(0.2);
    expect(sd).toBeGreaterThan(0.85);
    expect(sd).toBeLessThan(1.15);
    expect(Math.max(...vals)).toBeLessThan(4);
  });

  it('テンプレートそのものは高い値になり、位置がずれていても探索で回復する', () => {
    const tpl = openaiTemplate();
    const t = new PhaseTest({ tiles: [tpl], sigma: [1e-4], sx: 1, sy: 1 }, [0]);
    expect(t.fixed()).toBeGreaterThan(8);
    const shifted = Float64Array.from(
      { length: 256 },
      (_, k) => tpl[(((k >> 4) + 3) % 16) * 16 + (((k & 15) + 5) % 16)],
    );
    const ts = new PhaseTest({ tiles: [shifted], sigma: [1e-4], sx: 1, sy: 1 }, [0]);
    expect(ts.fixed()).toBeLessThan(3);
    const { s, z } = ts.searchWithDecoys();
    expect(s).toBeGreaterThan(8);
    expect(z).toBeGreaterThan(6);
  });

  it('チャンネル間で位相が連動していても過大評価しない (同じ周波数の成分はまとめて数える)', () => {
    const r = rng(12);
    const vals: number[] = [];
    for (let i = 0; i < 300; i++) {
      const tiles = [0, 1, 2].map(() =>
        Float64Array.from({ length: 256 }, () => (r() - 0.5) * 0.02),
      );
      const offset = new Map<number, number>();
      for (const [ch, a, b, phase] of OAI_PHASE) {
        const self = (a === 0 || a === -8) && (b === 0 || b === -8);
        const key = (a + 8) * 16 + (b + 8);
        if (!offset.has(key)) offset.set(key, self ? (r() < 0.5 ? 0 : Math.PI) : r() * 2 * Math.PI);
        for (let k = 0; k < 256; k++)
          tiles[ch][k] += Math.cos(
            (2 * Math.PI * (a * (k >> 4) + b * (k & 15))) / 16 + phase + offset.get(key)!,
          );
      }
      vals.push(new PhaseTest({ tiles, sigma: [0.2, 0.2, 0.2], sx: 1, sy: 1 }, [0, 1, 2]).fixed());
    }
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);

    expect(Math.abs(mean)).toBeLessThan(0.2);
    expect(sd).toBeGreaterThan(0.85);
    expect(sd).toBeLessThan(1.15);
  });

  it('偶然の一致の確率の見積もり', () => {
    expect(upperTail(0)).toBeCloseTo(0.5, 6);
    expect(upperTail(1.96)).toBeCloseTo(0.025, 4);
    expect(upperTail(4.5) / 3.4e-6).toBeCloseTo(1, 1);
    expect(upperTail(-1)).toBeCloseTo(1 - upperTail(1), 9);

    expect(searchTail(5) / upperTail(5)).toBeGreaterThan(30);
    expect(searchTail(5.5)).toBeLessThan(2e-6);
    expect(oneIn(3.4e-6)).toBe('30 万分の 1');
    expect(oneIn(0.002)).toBe('500 分の 1');
    expect(oneIn(2.4e-9)).toBe('4 億分の 1');
    expect(chance(5, 3)).toBe(oneIn(upperTail(5) * 3));
  });

  it('縮小された画像では、出力側のナイキストを超える成分を使わない', () => {
    const tpl = openaiTemplate();
    const full = new PhaseTest({ tiles: [tpl], sigma: [1e-4], sx: 1, sy: 1 }, [0]).count;
    const half = new PhaseTest({ tiles: [tpl], sigma: [1e-4], sx: 0.5, sy: 0.5 }, [0]).count;
    expect(half).toBeLessThan(full);
    expect(half).toBeGreaterThan(0);
  });
});

describe('加工の痕跡', () => {
  it('平坦な色面の割合: 写真風は小さく、減色すると大きい', () => {
    const photo = photoLike(400, 400, 61, 3);
    expect(flatFraction(photo)).toBeLessThan(0.05);
    const poster = photoLike(400, 400, 61, 0);
    for (let i = 0; i < poster.data.length; i++)
      if (i % 4 !== 3) poster.data[i] = Math.round(poster.data[i] / 48) * 48;
    expect(flatFraction(poster)).toBeGreaterThan(0.5);
  });
});

describe('Google の 16px 固定パターン', () => {
  const withPattern = (
    w: number,
    h: number,
    amp: number,
    shiftX = 0,
    shiftY = 0,
    seed = 41,
    noise = 1.5,
  ): Pixels => {
    const px = photoLike(w, h, seed, noise);
    const dither = rng(97);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;

        for (let c = 0; c < 3; c++)
          px.data[i + c] =
            px.data[i + c] +
            (dither() - 0.5) +
            amp * 16 * GOO_PATTERN[((y + shiftY) % 16) * 16 + ((x + shiftX) % 16)];
      }
    }
    return px;
  };

  const shrink = (src: Pixels, w: number, h: number): Pixels => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sx = Math.floor(((x + 0.5) * src.width) / w);
        const sy = Math.floor(((y + 0.5) * src.height) / h);
        for (let c = 0; c < 4; c++)
          data[(y * w + x) * 4 + c] = src.data[(sy * src.width + sx) * 4 + c];
      }
    }
    return { width: w, height: h, data };
  };

  const crop = (src: Pixels, x0: number, y0: number, w: number, h: number): Pixels => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      data.set(
        src.data.subarray(((y + y0) * src.width + x0) * 4, ((y + y0) * src.width + x0 + w) * 4),
        y * w * 4,
      );
    return { width: w, height: h, data };
  };

  const blockNoise = (px: Pixels, amp: number, seed: number): Pixels => {
    const r = rng(seed);
    const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
    const basis = (u: number, x: number) => Math.cos((Math.PI * (2 * x + 1) * u) / 16);
    for (let by = 0; by < px.height; by += 8) {
      for (let bx = 0; bx < px.width; bx += 8) {
        const c = Array.from({ length: 9 }, () => amp * gauss());
        for (let y = 0; y < 8 && by + y < px.height; y++) {
          for (let x = 0; x < 8 && bx + x < px.width; x++) {
            let v = 0;
            for (let u = 0; u < 3; u++)
              for (let w = 0; w < 3; w++) v += c[u * 3 + w] * basis(u, y) * basis(w, x);
            const i = ((by + y) * px.width + bx + x) * 4;
            for (let ch = 0; ch < 3; ch++) px.data[i + ch] = px.data[i + ch] + v;
          }
        }
      }
    }
    return px;
  };

  it('判定するのは、サイズが 2K 系の出力と整合する画像だけ', () => {
    expect(is2K(2752, 1536)).toBe(true);
    expect(is2K(2048, 2048)).toBe(true);
    expect(is2K(2576, 1438)).toBe(false);
    expect(is2K(2048, 2040)).toBe(false);
    expect(is2K(1024, 1024)).toBe(false);

    expect(candidates2K(2576, 1438)).toContainEqual([2752, 1536]);
    expect(candidates2K(2576, 1438).length).toBeLessThanOrEqual(8);
    expect(candidates2K(1024, 1024)).toEqual([]);
    expect(candidates2K(1376, 768)).toEqual([]);

    expect(candidates2K(2560, 2560)).toContainEqual([2048, 2048]);
    expect(candidates2K(4096, 4096)).toContainEqual([2048, 2048]);
    expect(candidates2K(6000, 6000)).toEqual([]);

    expect(googleTileMatch(withPattern(640, 600, 0.2))).toBeUndefined();
  });
  it('パターンが乗っていれば、位相一致と整合フィルタの両方が高くなる', () => {
    const { sc, lc } = googleTileMeasure(withPattern(1600, 1200, 0.05), 1600, 1200);
    expect(sc).toBeGreaterThan(6);
    expect(lc).toBeGreaterThan(9);
  });
  it('パターンが強いほど値も大きい (デコイにパターンが漏れて頭打ちにならない)', () => {
    const weak = googleTileMeasure(withPattern(1600, 1200, 0.05), 1600, 1200);
    const strong = googleTileMeasure(withPattern(1600, 1200, 0.3), 1600, 1200);
    expect(strong.sc).toBeGreaterThan(weak.sc);
    expect(strong.lc).toBeGreaterThan(weak.lc);
  });
  it('1 画素以内の位置ずれ (配信時の再レンダリングなど) は、窓の探索で吸収する', () => {
    const { sc, lc } = googleTileMeasure(withPattern(1600, 1200, 0.05, 1, 0), 1600, 1200);
    expect(sc).toBeGreaterThan(6);
    expect(lc).toBeGreaterThan(9);

    const far = googleTileMeasure(withPattern(1600, 1200, 0.05, 5, 7), 1600, 1200);
    expect(far.sc).toBeLessThan(3);
    expect(far.lc).toBeLessThan(4);
  });
  it('パターンの無い画像では、どちらの統計量も小さい', () => {
    for (let seed = 80; seed < 86; seed++) {
      const { sc, lc } = googleTileMeasure(photoLike(1600, 1200, seed, 6), 1600, 1200);
      expect(sc).toBeLessThan(3.4);
      expect(lc).toBeLessThan(3.6);
    }
  });
  it('8px 格子に揃ったノイズ (JPEG 圧縮相当) があっても過大評価しない (デコイで較正)', () => {
    let s2 = 0;
    let l2 = 0;
    for (let seed = 0; seed < 8; seed++) {
      const { sc, lc } = googleTileMeasure(
        blockNoise(photoLike(1600, 1200, 60 + seed, 1), 3, 700 + seed),
        1600,
        1200,
      );
      expect(sc).toBeLessThan(3.2);
      expect(lc).toBeLessThan(3.2);
      s2 += sc * sc;
      l2 += lc * lc;
    }

    expect(Math.sqrt(s2 / 8)).toBeLessThan(2.2);
    expect(Math.sqrt(l2 / 8)).toBeLessThan(2.2);
  });
  it('2K 系の原寸の画像で、強いパターンは「Google で作成」の根拠になる', () => {
    const px = withPattern(2048, 2048, 0.05);
    const m = googleTileMatch(px)!;
    expect(m).toMatchObject({
      level: 'definitive',
      kind: 'native',
      width: 2048,
      height: 2048,
      tested: 1,
    });
    expect(m.p).toBeLessThan(1e-7);
    expect(googleTileEvidence(px)[0]).toMatchObject({
      id: 'gridprint-google',
      strength: 'definitive',
      provider: 'Google (Gemini / Imagen)',
    });
  });
  it('2K 系の画像が縮小保存されていても、元の解像度の候補から探して一致させる', () => {
    const px = shrink(withPattern(2048, 2048, 0.1), 1920, 1920);
    const m = googleTileMatch(px)!;
    expect(m).toMatchObject({ kind: 'resized', width: 2048, height: 2048 });
    expect(['strong', 'definitive']).toContain(m.level);
    expect(m.tested).toBeGreaterThan(1);
    expect(googleTileEvidence(px)[0].title).toContain('縮小保存');
  });
  it('2K 系の画像が拡大保存されていても、元の解像度の候補から探して一致させる', () => {
    const src = withPattern(2048, 2048, 0.1);
    const px = shrink(src, 2560, 2560);
    const m = googleTileMatch(px)!;
    expect(m).toMatchObject({ kind: 'resized', width: 2048, height: 2048 });
    expect(['strong', 'definitive']).toContain(m.level);
    expect(googleTileEvidence(px)[0].title).toContain('拡大保存');

    const twice = googleTileMatch(shrink(src, 4096, 4096))!;
    expect(twice).toMatchObject({ kind: 'resized', width: 2048, height: 2048 });
    expect(['strong', 'definitive']).toContain(twice.level);
  });
  it('右や下だけを切り落とした画像は、左上を原点として照合する', () => {
    const px = crop(withPattern(2048, 2048, 0.1), 0, 0, 1800, 1700);
    const m = googleTileMatch(px)!;

    expect(m).toMatchObject({ kind: 'anchored', level: 'strong' });
    expect(googleTileEvidence(px)[0].title).toContain('切り抜き');
  });
  it('半端な位置で切り抜かれた画像は、原点を 16×16 通り探す (水準は 1 段下げ、確定にはしない)', () => {
    const px = crop(withPattern(2048, 2048, 0.3), 5, 7, 2000, 2000);
    const m = googleTileMatch(px)!;
    expect(m).toMatchObject({ kind: 'cropped', level: 'strong', shift: [9, 11] });
    expect(googleTileEvidence(px)[0]).toMatchObject({ id: 'gridprint-google', strength: 'strong' });

    expect(googleTileMatch(withPattern(2048, 2048, 0.3))!.level).toBe('definitive');
  });
  it('パターンの無い画像は、切り抜きの仮説でも一致にならない', () => {
    for (let seed = 90; seed < 94; seed++) {
      const m = googleTileMatch(blockNoise(photoLike(1500, 1100, seed, 4), 2, 800 + seed));
      expect(m?.level ?? 'none').toBe('none');
    }
  });
  it('左右反転・90° 回転された画像は、タイルの向きを戻して一致させる', () => {
    const src = withPattern(2304, 1856, 0.1);
    for (const o of [1, 6]) {
      const px = orientPixels(src, o);
      const m = googleTileMatch(px)!;
      expect(m.kind).toBe('native');
      expect(m.orient).toBeDefined();
      expect(['strong', 'definitive']).toContain(m.level);
      expect(googleTileEvidence(px)[0].title).toMatch(/左右反転|90° 回転/);
    }
  });
});

describe('可視透かし', () => {
  const withSparkle = (
    bg: Pixels,
    r: number,
    dx: number,
    dy = dx,
    a = 0.5,
    color: [number, number, number] = [255, 255, 255],
  ): Pixels => {
    const cx = bg.width - dx;
    const cy = bg.height - dy;
    for (
      let y = Math.max(0, Math.floor(cy - r * 1.2));
      y < Math.min(bg.height, cy + r * 1.2);
      y++
    ) {
      for (
        let x = Math.max(0, Math.floor(cx - r * 1.2));
        x < Math.min(bg.width, cx + r * 1.2);
        x++
      ) {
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
          bg.data[k + c] = bg.data[k + c] * (1 - a * cover) + color[c] * a * cover;
      }
    }
    return bg;
  };

  it('Gemini のスパークルを、元の大きさでも、縮小・拡大された大きさでも検出する', () => {
    const cases: [number, number, number, number][] = [
      [1536, 1280, 56, 112],
      [1024, 1024, 13, 35.5],
      [800, 600, 20, 41],
      [1400, 1400, 70, 140],
    ];

    const scene = (w: number, h: number, seed: number): Pixels => {
      const r = rng(seed);
      const data = new Uint8ClampedArray(w * h * 4);
      const ph = [r() * 6, r() * 6, r() * 6];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          for (let c = 0; c < 3; c++)
            data[i + c] =
              90 +
              25 * c +
              35 * Math.sin(x / 140 + ph[c]) * Math.cos(y / 170 + ph[c]) +
              (r() - 0.5) * 6;
          data[i + 3] = 255;
        }
      }
      return { width: w, height: h, data };
    };
    for (const [w, h, r, dist] of cases) {
      const px = withSparkle(scene(w, h, 8), r, dist);
      const m = matchSparkle(px)!;
      expect(m.ncc).toBeGreaterThan(0.8);
      expect(Math.abs(m.radius / r - 1)).toBeLessThan(0.2);

      expect(Math.abs(m.edge - 0.5)).toBeLessThan(0.08);
      expect(m.edgeOk).toBeGreaterThanOrEqual(6);
      expect(m.edgeSpread).toBeLessThan(0.12);
      expect(Math.abs(w - m.cx - dist)).toBeLessThan(r * 0.15);
      expect(sparkleLevel(m)).toBe('strong');
      expect(visibleEvidence(px).map((e) => e.id)).toEqual(['visible-gemini']);
    }
  });

  it('模様のある背景でも、濃さと輪郭の段差で検出する', () => {
    const px = withSparkle(photoLike(1024, 1024, 12, 22), 28, 56);
    const m = matchSparkle(px)!;
    expect(m.edgeSectors).toBeGreaterThanOrEqual(6);
    expect(m.edgeOk).toBeGreaterThanOrEqual(6);
    expect(sparkleLevel(m)).toBeDefined();
  });

  it('白を 0.5 の濃さで重ねたものでなければ採らない', () => {
    expect(visibleEvidence(withSparkle(photoLike(1024, 1024, 9), 13, 35.5, 35.5, 1))).toEqual([]);

    expect(visibleEvidence(withSparkle(photoLike(1024, 1024, 9), 13, 35.5, 35.5, 0.2))).toEqual([]);

    const yellow = matchSparkle(
      withSparkle(photoLike(1024, 1024, 9), 13, 35.5, 35.5, 0.5, [255, 230, 40]),
    )!;
    expect(yellow.ncc).toBeGreaterThan(0.6);
    expect(sparkleLevel(yellow)).toBeUndefined();

    expect(
      visibleEvidence(withSparkle(photoLike(1024, 1024, 9), 13, 35.5, 35.5, 0.5, [0, 0, 0])),
    ).toEqual([]);
  });

  it('決まった位置 (右端・下端から 1.5〜3.1 R) に無い星は探さない', () => {
    expect(visibleEvidence(withSparkle(photoLike(1024, 1024, 9), 13, 90))).toEqual([]);
    expect(visibleEvidence(withSparkle(photoLike(1024, 1024, 9), 13, 500))).toEqual([]);
  });

  it('透かしが 2 回重なった濃さ (0.75) と、下が切り落とされた配置は、中程度の根拠にする', () => {
    const twice = matchSparkle(withSparkle(photoLike(1024, 1024, 10), 24, 49, 49, 0.75))!;
    expect(Math.abs(twice.opacity - 0.75)).toBeLessThan(0.06);
    expect(sparkleLevel(twice)).toBe('moderate');

    const cut = matchSparkle(withSparkle(photoLike(1024, 1024, 10), 24, 49, 37))!;
    expect(Math.abs(cut.kx - cut.ky)).toBeGreaterThan(0.2);
    expect(sparkleLevel(cut)).toBe('moderate');
  });

  it('ロゴの無い画像では出ない', () => {
    for (let seed = 40; seed < 48; seed++)
      expect(visibleEvidence(photoLike(400, 400, seed, 10))).toEqual([]);
  });

  it('DALL·E 2 のカラーバー', () => {
    const px = photoLike(256, 256, 9);
    expect(hasDalleBar(px)).toBe(false);
    const colors = [
      [255, 255, 102],
      [66, 255, 255],
      [81, 218, 76],
      [255, 110, 60],
      [60, 70, 255],
    ];
    for (let y = 240; y < 256; y++)
      for (let x = 176; x < 256; x++)
        px.data.set(colors[Math.floor((x - 176) / 16)], (y * 256 + x) * 4);
    expect(visibleEvidence(px).map((e) => e.id)).toContain('visible-dalle');
  });
});
