import { describe, expect, it } from 'vitest';
import { FftLine, fft1d, fft2dRect, powerSpectrum } from '../src/core/fft';
import { mulberry32 } from '../src/core/phasetest';

function naive(
  re: Float64Array,
  im: Float64Array,
  nx: number,
  ny: number,
): { re: Float64Array; im: Float64Array } {
  const outRe = new Float64Array(nx * ny);
  const outIm = new Float64Array(nx * ny);
  for (let ky = 0; ky < ny; ky++) {
    for (let kx = 0; kx < nx; kx++) {
      let r = 0;
      let i = 0;
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const ang = -2 * Math.PI * ((kx * x) / nx + (ky * y) / ny);
          r += re[y * nx + x] * Math.cos(ang) - im[y * nx + x] * Math.sin(ang);
          i += re[y * nx + x] * Math.sin(ang) + im[y * nx + x] * Math.cos(ang);
        }
      }
      outRe[ky * nx + kx] = r;
      outIm[ky * nx + kx] = i;
    }
  }
  return { re: outRe, im: outIm };
}

describe('FFT', () => {
  const rand = mulberry32(5);

  it('表を使う 1 次元の変換は、fft1d と同じ結果になる', () => {
    for (const n of [2, 8, 64, 1024]) {
      const re = Float64Array.from({ length: n + 3 }, () => rand() - 0.5);
      const im = Float64Array.from({ length: n + 3 }, () => rand() - 0.5);
      const re2 = Float64Array.from(re);
      const im2 = Float64Array.from(im);

      fft1d(re, im, 3, n, 1);
      new FftLine(n).transform(re2, im2, 3);
      for (let i = 0; i < n + 3; i++) {
        expect(re2[i]).toBeCloseTo(re[i], 9);
        expect(im2[i]).toBeCloseTo(im[i], 9);
      }
    }
  });

  it('縦横の長さが違う 2 次元の変換は、定義どおりの DFT と一致する', () => {
    const nx = 8;
    const ny = 32;
    const re = Float64Array.from({ length: nx * ny }, () => rand() - 0.5);
    const im = Float64Array.from({ length: nx * ny }, () => rand() - 0.5);
    const want = naive(re, im, nx, ny);
    fft2dRect(re, im, nx, ny);
    for (let i = 0; i < nx * ny; i++) {
      expect(re[i]).toBeCloseTo(want.re[i], 9);
      expect(im[i]).toBeCloseTo(want.im[i], 9);
    }
  });

  it('下の行が 0 の配列では、行の変換を先頭の行だけにしても同じ結果になる', () => {
    const nx = 16;
    const ny = 16;
    const rows = 5;
    const re = new Float64Array(nx * ny);
    const im = new Float64Array(nx * ny);
    for (let i = 0; i < rows * nx; i++) re[i] = rand() - 0.5;
    const want = naive(re, im, nx, ny);
    fft2dRect(re, im, nx, ny, rows);
    for (let i = 0; i < nx * ny; i++) {
      expect(re[i]).toBeCloseTo(want.re[i], 9);
      expect(im[i]).toBeCloseTo(want.im[i], 9);
    }
  });

  it('パワースペクトルは、単一の正弦波で 2 点だけが立つ', () => {
    const n = 32;
    const img = Float64Array.from({ length: n * n }, (_, i) =>
      Math.cos((2 * Math.PI * (3 * (i % n) + 5 * Math.floor(i / n))) / n),
    );
    const p = powerSpectrum(img, n);
    const peak = (n * n) / 2;
    expect(p[5 * n + 3]).toBeCloseTo(peak * peak, 3);
    expect(p[(n - 5) * n + (n - 3)]).toBeCloseTo(peak * peak, 3);
    let rest = 0;
    for (let i = 0; i < n * n; i++)
      if (i !== 5 * n + 3 && i !== (n - 5) * n + (n - 3)) rest = Math.max(rest, p[i]);
    expect(rest).toBeLessThan(1e-12);
  });
});
