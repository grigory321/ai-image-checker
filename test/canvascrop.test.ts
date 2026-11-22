import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type CropKey,
  JOINT,
  TILT_MIN_ANGLE,
  broadbandChance,
  canvasCropTrace,
  carrierTilt,
  cropGate,
  cropGateJoint,
  decodeCropKey,
} from '../src/core/canvascrop';
import { canvasKeyEvidence } from '../src/core/canvasevidence';
import {
  type CanvasKey,
  buildCanvasKey,
  canvasLuma,
  canvasParts,
  canvasPartsOf,
  decodeCanvasKey,
  resizePlane,
  rotateExpanded,
  rotatePlane,
} from '../src/core/canvaskey';
import { mulberry32 } from '../src/core/phasetest';
import type { Pixels } from '../src/core/types';

const SIZE = 512;
const GRID = 256;

const CARRIERS: [number, number][] = [
  [-5, 35],
  [5, 45],
  [-5, 55],
  [5, 65],
  [-5, 75],
  [5, 85],
  [-5, 95],
];
const PHASES = [0.4, 2.1, 5.0, 1.3, 3.7, 0.9, 4.4];

function noiseGrid(seed: number): Float64Array {
  const rand = mulberry32(seed);
  return Float64Array.from({ length: GRID * GRID }, () => (rand() < 0.5 ? -1 : 1));
}

interface Pattern {
  carriers: number;
  broadband?: Float64Array;

  gain?: number;

  mirrored?: boolean;
}

function image(w: number, h: number, seed: number, pat?: Pattern): Pixels {
  const rand = mulberry32(seed);
  const bb = pat?.broadband ? resizePlane(pat.broadband, GRID, GRID, w, h) : undefined;
  const data = new Uint8ClampedArray(w * h * 4);
  const fx = 0.004 + rand() * 0.01;
  const fy = 0.004 + rand() * 0.01;
  const ph = rand() * 6;
  for (let y = 0; y < h; y++) {
    const v0 = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u0 = (x + 0.5) / w;
      let p = 0;
      if (pat) {
        for (let k = 0; k < CARRIERS.length; k++) {
          p +=
            pat.carriers *
            Math.cos(2 * Math.PI * (CARRIERS[k][0] * u0 + CARRIERS[k][1] * v0) + PHASES[k]);
          if (pat.mirrored)
            p +=
              pat.carriers *
              Math.cos(2 * Math.PI * (-CARRIERS[k][0] * u0 + CARRIERS[k][1] * v0) + PHASES[k]);
        }
        if (bb) p += (pat.gain ?? 0.5) * bb[y * w + x];
      }
      const v = 128 + 60 * Math.sin(x * fx + ph) * Math.cos(y * fy) + (rand() - 0.5) * 2 + p;
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function cut(px: Pixels, left: number, top: number, right: number, bottom: number): Pixels {
  const w = px.width - left - right;
  const h = px.height - top - bottom;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    data.set(
      px.data.subarray(((y + top) * px.width + left) * 4, ((y + top) * px.width + left + w) * 4),
      y * w * 4,
    );
  return { width: w, height: h, data };
}

function pad(px: Pixels, left: number, top: number, right: number, bottom: number): Pixels {
  const w = px.width + left + right;
  const h = px.height + top + bottom;
  const data = new Uint8ClampedArray(w * h * 4).fill(200);
  for (let y = 0; y < px.height; y++)
    data.set(
      px.data.subarray(y * px.width * 4, (y + 1) * px.width * 4),
      ((y + top) * w + left) * 4,
    );
  return { width: w, height: h, data };
}

function turn(px: Pixels, phi: number): Pixels {
  const { width: w, height: h } = px;
  const data = new Uint8ClampedArray(w * h * 4).fill(128);
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i + 3] = 255;

      const u = cx + c * (x - cx) + s * (y - cy);
      const v = cy - s * (x - cx) + c * (y - cy);
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) continue;
      const fx = u - x0;
      const fy = v - y0;
      const at = (xx: number, yy: number) => px.data[(yy * w + xx) * 4];
      const val =
        (1 - fy) * ((1 - fx) * at(x0, y0) + fx * at(x0 + 1, y0)) +
        fy * ((1 - fx) * at(x0, y0 + 1) + fx * at(x0 + 1, y0 + 1));
      data[i] = data[i + 1] = data[i + 2] = val;
    }
  }
  return { width: w, height: h, data };
}

function makeCropKey(key: CanvasKey): CropKey {
  const C = key.size;
  const H = C / 2;
  const amp = CARRIERS.map(([fx, fy]) => {
    let re = 0;
    let im = 0;
    for (let y = 0; y < C; y++) {
      for (let x = 0; x < C; x++) {
        const th = (-2 * Math.PI * (fx * x + fy * y)) / C;
        re += key.data[y * C + x] * Math.cos(th);
        im += key.data[y * C + x] * Math.sin(th);
      }
    }
    return { fx, fy, re, im };
  });

  const rest = Float64Array.from(key.data);
  for (const c of amp) {
    for (let y = 0; y < C; y++) {
      for (let x = 0; x < C; x++) {
        const th = (2 * Math.PI * (c.fx * x + c.fy * y)) / C;
        rest[y * C + x] -= (2 / (C * C)) * (c.re * Math.cos(th) - c.im * Math.sin(th));
      }
    }
  }
  const data = new Int8Array(H * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < H; x++) {
      const v =
        (rest[2 * y * C + 2 * x] +
          rest[2 * y * C + 2 * x + 1] +
          rest[(2 * y + 1) * C + 2 * x] +
          rest[(2 * y + 1) * C + 2 * x + 1]) /
        4;
      data[y * H + x] = Math.max(-8, Math.min(7, Math.round(v / 12)));
    }
  }
  const top = Math.max(...amp.map((c) => Math.hypot(c.re, c.im)));
  return {
    size: H,
    frame: C,
    carriers: amp.map((c) => ({ ...c, re: c.re / top, im: c.im / top })),
    data,
  };
}

const SIZES: [number, number][] = [
  [900, 720],
  [720, 900],
  [800, 800],
  [960, 640],
  [700, 860],
  [880, 760],
];

describe('正規化座標の鍵: 切り抜き・余白つきの画像', () => {
  const pat: Pattern = { carriers: 0.12, broadband: noiseGrid(3) };
  const key: CanvasKey = buildCanvasKey(
    'test',
    'テスト',
    'Google',
    SIZES.map(([w, h], i) => canvasParts(image(w, h, 40 + i, pat), SIZE, true)!),
    SIZE,
    true,
  );
  key.crop = makeCropKey(key);
  const src = image(920, 760, 77, pat);
  const trace = (px: Pixels, force = false) => {
    const luma = canvasLuma(px)!;
    return canvasCropTrace(
      luma,
      px.width,
      px.height,
      canvasPartsOf(luma, px.width, px.height, SIZE).res,
      key,
      force,
    )!;
  };

  it('切り抜かれていない画像は、そのままの枠で一致する', () => {
    const ev = canvasKeyEvidence(src, [key]);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ id: 'canvasprint-test', direction: 'ai' });
    expect(ev[0].title).not.toContain('切り抜き');
  });

  it('切り抜かれた画像は、搬送波から倍率と位置を推定し、広帯域成分で裏付けて一致させる', () => {
    const cropped = cut(src, 46, 30, 110, 84);
    if (process.env.DEBUG_CROP)
      console.log('DEBUG', JSON.stringify(trace(cropped, true)), JSON.stringify(trace(src, true)));
    const t = trace(cropped);
    expect(t.level).not.toBe('none');
    expect(Math.abs(t.broadband!.sx - 764 / 920)).toBeLessThan(0.004);
    expect(Math.abs(t.carriers!.sy - 646 / 760)).toBeLessThan(0.002);

    expect(Math.abs(t.broadband!.x - (46 / 920) * (SIZE / 2))).toBeLessThan(2.5);
    expect(Math.abs(t.broadband!.y - (30 / 760) * (SIZE / 2))).toBeLessThan(2.5);
    expect(t.carriers!.mirror).toBeLessThan(0.1);
    expect(t.carriers!.coherence).toBeGreaterThan(0.95);
    const ev = canvasKeyEvidence(cropped, [key]);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ id: 'canvasprint-test', direction: 'ai', provider: 'Google' });
    expect(ev[0].title).toContain('切り抜き');
    expect(ev[0].detail).toContain('横 83%・縦 85%');
  });

  it('切り抜いてから縮小した画像 (スクリーンショット) でも一致する', () => {
    const cropped = cut(src, 20, 64, 58, 12);
    const small: Pixels = {
      width: 590,
      height: 479,
      data: new Uint8ClampedArray(590 * 479 * 4).fill(255),
    };
    const luma = new Float64Array(cropped.width * cropped.height);
    for (let i = 0; i < luma.length; i++) luma[i] = cropped.data[i * 4];
    const r = resizePlane(luma, cropped.width, cropped.height, small.width, small.height);
    for (let i = 0; i < r.length; i++)
      small.data[i * 4] = small.data[i * 4 + 1] = small.data[i * 4 + 2] = r[i];
    const t = trace(small);
    expect(t.level).not.toBe('none');
    expect(Math.abs(t.broadband!.sx - 842 / 920)).toBeLessThan(0.004);
  });

  it('余白を足した画像は、元の枠が画像の一部を占めるとして一致させる', () => {
    const padded = pad(src, 70, 40, 50, 90);
    const t = trace(padded);
    expect(t.level).not.toBe('none');
    expect(Math.abs(t.broadband!.sx - 1040 / 920)).toBeLessThan(0.007);
    expect(t.broadband!.x).toBeLessThan(0);
    const ev = canvasKeyEvidence(padded, [key]);
    expect(ev[0].title).toContain('切り抜き');
    expect(ev[0].detail).toContain('余白');
  });

  it('パターンの無い画像は、切り抜きの仮説でも一致しない', () => {
    for (const seed of [201, 202]) {
      const plain = image(900, 700, seed);
      expect(trace(plain).level).toBe('none');
      expect(canvasKeyEvidence(plain, [key]).map((e) => e.id)).toEqual(['canvasprint-none']);
    }
  });

  it('搬送波だけが合う模様 (広帯域成分が無い) は、搬送波が強くても一致としない', () => {
    const fake = cut(image(920, 760, 78, { carriers: 0.12 }), 46, 30, 110, 84);
    const t = trace(fake, true);

    expect(t.comb.t).toBeGreaterThan(60);
    expect(t.carriers!.coherence).toBeGreaterThan(0.95);

    expect(t.broadband!.z).toBeLessThan(6);
    expect(trace(fake).level).toBe('none');
    expect(canvasKeyEvidence(fake, [key]).map((e) => e.id)).toEqual(['canvasprint-none']);
  });

  it('パターンが弱く、搬送波も広帯域成分も単独の基準に届かない画像は、2 つを合わせて判定する', () => {
    const weak = cut(
      image(920, 760, 81, { carriers: 0.0045, broadband: pat.broadband, gain: 0.013 }),
      9,
      6,
      7,
      5,
    );
    const forced = trace(weak, true);

    expect(cropGate(CARRIERS.length, forced.comb, forced.carriers!)).toBe(false);

    expect(cropGateJoint(forced.carriers!)).toBe(true);
    expect(broadbandChance(forced.broadband!)).toBeLessThan(JOINT.chance);
    const t = trace(weak);
    expect(t.level).toBe('match');
    expect(t.joint).toBe(true);
    const ev = canvasKeyEvidence(weak, [key]);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ id: 'canvasprint-test', strength: 'moderate', direction: 'ai' });
    expect(ev[0].title).toContain('合わせて判定');
    expect(ev[0].detail).toContain('2 つの証拠を合わせて');
  });

  it('結合の基準でも、搬送波だけ・広帯域成分の弱い一致だけでは一致としない', () => {
    const fake = cut(image(920, 760, 82, { carriers: 0.006 }), 9, 6, 7, 5);
    const f = trace(fake, true);
    expect(cropGateJoint(f.carriers!)).toBe(true);
    expect(broadbandChance(f.broadband!)).toBeGreaterThan(JOINT.chance);
    expect(trace(fake).level).toBe('none');

    const noCarrier = cut(
      image(920, 760, 83, { carriers: 0, broadband: pat.broadband, gain: 0.013 }),
      9,
      6,
      7,
      5,
    );
    const n = trace(noCarrier);
    expect(n.level).toBe('none');
    expect(n.broadband).toBeUndefined();
  });

  it('横の符号が両方ある格子 (市松模様など) は、鏡像の電力で除外する', () => {
    const board = cut(image(920, 760, 79, { carriers: 0.12, mirrored: true }), 46, 30, 110, 84);
    const t = trace(board, true);
    expect(t.comb.t).toBeGreaterThan(60);
    expect(t.carriers!.mirror).toBeGreaterThan(0.5);
    expect(trace(board).level).toBe('none');

    expect(trace(board).broadband).toBeUndefined();
  });

  describe('回転された画像', () => {
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const tilt = (px: Pixels) => {
      const luma = canvasLuma(px)!;
      return carrierTilt(
        canvasPartsOf(luma, px.width, px.height, SIZE).res,
        key,
        px.width / px.height,
      );
    };

    it('搬送波の並びの傾きから回転角を読み取り、戻してから照合する', () => {
      for (const deg of [2, -1.3]) {
        const turned = turn(src, rad(deg));

        expect(trace(turned).level).toBe('none');
        const t = tilt(turned)!;
        expect(t).toBeDefined();
        expect(Math.abs(t.theta - rad(deg))).toBeLessThan(rad(0.05));
        const ev = canvasKeyEvidence(turned, [key]);
        expect(ev).toHaveLength(1);
        expect(ev[0]).toMatchObject({
          id: 'canvasprint-test',
          category: 'watermark',
          direction: 'ai',
          provider: 'Google',
        });
        expect(ev[0].title).toContain(`${Math.abs(deg).toFixed(1)}° の回転を戻し`);

        expect(ev[0].detail).toContain(deg > 0 ? '反時計回りに' : '時計回りに');
      }
    });

    it('回転のあとで切り抜かれた画像 (傾き補正) でも一致する', () => {
      const turned = cut(turn(src, rad(-3)), 60, 50, 60, 50);
      const t = tilt(turned)!;
      expect(Math.abs(t.theta - rad(-3))).toBeLessThan(rad(0.05));
      const ev = canvasKeyEvidence(turned, [key]);
      expect(ev[0]).toMatchObject({ id: 'canvasprint-test', category: 'watermark' });
      expect(ev[0].title).toContain('3.0° の回転を戻し');
    });

    it('回転していない画像・パターンの無い画像では、回転角を読み取らない', () => {
      expect(tilt(src)).toBeUndefined();
      expect(tilt(cut(src, 46, 30, 110, 84))).toBeUndefined();
      for (const seed of [201, 202]) {
        const plain = turn(image(900, 700, seed), rad(2));
        expect(tilt(plain)).toBeUndefined();
        expect(canvasKeyEvidence(plain, [key]).map((e) => e.id)).toEqual(['canvasprint-none']);
      }
    });

    it('搬送波だけが合う模様を回転させたものは、角度を読み取れても一致としない', () => {
      const fake = turn(image(920, 760, 78, { carriers: 0.12 }), rad(2));
      const t = tilt(fake)!;
      expect(Math.abs(t.theta - rad(2))).toBeLessThan(rad(0.05));
      expect(canvasKeyEvidence(fake, [key]).map((e) => e.id)).toEqual(['canvasprint-none']);
    });

    it('rotatePlane は、回した画像を元の向きに戻す', () => {
      const w = 300;
      const h = 220;
      const plane = Float64Array.from(
        { length: w * h },
        (_, i) => 128 + 60 * Math.sin((i % w) * 0.11) * Math.cos(Math.floor(i / w) * 0.07),
      );
      const phi = rad(4);
      expect(Math.abs(phi)).toBeGreaterThan(TILT_MIN_ANGLE);

      const back = rotatePlane(rotatePlane(plane, w, h, -phi, 0), w, h, phi, 0);
      let worst = 0;
      for (let y = 40; y < h - 40; y++)
        for (let x = 40; x < w - 40; x++)
          worst = Math.max(worst, Math.abs(back[y * w + x] - plane[y * w + x]));
      expect(worst).toBeLessThan(0.5);

      const one = new Float64Array(w * h);
      one[(Math.round((h - 1) / 2) + 20) * w + Math.round((w - 1) / 2) + 80] = 1000;
      const moved = rotatePlane(one, w, h, Math.atan2(20, 80), 0);
      let at = 0;
      for (let i = 1; i < w * h; i++) if (moved[i] > moved[at]) at = i;
      expect(Math.abs(Math.floor(at / w) - Math.round((h - 1) / 2))).toBeLessThanOrEqual(1);
      expect((at % w) - Math.round((w - 1) / 2)).toBeGreaterThan(78);
    });

    it('rotateExpanded は、正方形でない画像を大きく回しても、全体が入る枠を返す', () => {
      for (const [w, h] of [
        [300, 200],
        [200, 300],
        [256, 256],
      ]) {
        const plane = new Float64Array(w * h).fill(100);
        for (const deg of [24, -72, 96, -120, 168, 180]) {
          const phi = rad(deg);
          const r = rotateExpanded(plane, w, h, phi, 0);
          expect(r.w).toBe(Math.ceil(w * Math.abs(Math.cos(phi)) + h * Math.abs(Math.sin(phi))));
          expect(r.h).toBe(Math.ceil(w * Math.abs(Math.sin(phi)) + h * Math.abs(Math.cos(phi))));
          expect(r.plane).toHaveLength(r.w * r.h);

          let area = 0;
          for (let i = 0; i < r.plane.length; i++) area += r.plane[i] / 100;
          expect(Math.abs(area / (w * h) - 1)).toBeLessThan(0.02);
          expect(r.plane[(r.h >> 1) * r.w + (r.w >> 1)]).toBeCloseTo(100, 6);
        }
      }

      const w = 240;
      const h = 160;
      const pic = Float64Array.from(
        { length: w * h },
        (_, i) => 128 + 60 * Math.sin((i % w) * 0.11) * Math.cos(Math.floor(i / w) * 0.07),
      );
      const phi = rad(33);
      const wide = rotateExpanded(pic, w, h, phi, 0);
      const same = rotatePlane(pic, w, h, phi, 0);
      const ox = (wide.w - w) >> 1;
      const oy = (wide.h - h) >> 1;
      let worst = 0;
      for (let y = 60; y < h - 60; y++)
        for (let x = 100; x < w - 100; x++)
          worst = Math.max(
            worst,
            Math.abs(wide.plane[(y + oy) * wide.w + x + ox] - same[y * w + x]),
          );
      expect(worst).toBeLessThan(8);
    });
  });

  it('同梱の付属データは、同梱の鍵の搬送波と一致している', () => {
    const main = decodeCanvasKey(
      new Uint8Array(readFileSync(new URL('../src/assets/canvas-google-key.bin', import.meta.url))),
    );
    const crop = decodeCropKey(
      new Uint8Array(
        readFileSync(new URL('../src/assets/canvas-google-crop.bin', import.meta.url)),
      ),
    );
    expect(crop.frame).toBe(main.size);
    expect(crop.size).toBe(main.size / 2);
    expect(crop.carriers).toHaveLength(7);

    const top = crop.carriers.reduce((a, c) =>
      Math.hypot(c.re, c.im) > Math.hypot(a.re, a.im) ? c : a,
    );
    const C = main.size;
    let re = 0;
    let im = 0;
    for (let y = 0; y < C; y++) {
      for (let x = 0; x < C; x++) {
        const th = (-2 * Math.PI * (top.fx * x + top.fy * y)) / C;
        re += main.data[y * C + x] * Math.cos(th);
        im += main.data[y * C + x] * Math.sin(th);
      }
    }
    const diff = Math.atan2(im, re) - Math.atan2(top.im, top.re);
    expect(Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff)))).toBeLessThan(0.02);
  });

  it('壊れた付属データは読み込まない', () => {
    expect(() =>
      decodeCropKey(new TextEncoder().encode('AICROP1\n{"size":8,"frame":16,"carriers":[]}\n')),
    ).toThrow();
    expect(() => decodeCropKey(new TextEncoder().encode('AIKEY1\n{}\n'))).toThrow();
  });
});
