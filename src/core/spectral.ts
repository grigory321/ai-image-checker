import { median, powerSpectrum } from './fft';
import type { Evidence, Pixels, SpectrumView } from './types';

function crop(px: Pixels, n: number, ch: number): Float64Array {
  const x0 = (px.width - n) >> 1;
  const y0 = (px.height - n) >> 1;
  const out = new Float64Array(n * n);
  const d = px.data;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = ((y0 + y) * px.width + x0 + x) * 4;
      out[y * n + x] = ch < 0 ? 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] : d[i + ch];
    }
  }
  return out;
}

function residual(img: Float64Array, n: number): Float64Array {
  const out = new Float64Array(n * n);
  const hann = Float64Array.from(
    { length: n },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)),
  );
  for (let y = 1; y < n - 1; y++) {
    for (let x = 1; x < n - 1; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) s += img[(y + dy) * n + x + dx];
      out[y * n + x] = (img[y * n + x] - s / 9) * hann[x] * hann[y];
    }
  }
  return out;
}

function makeView(p: Float64Array, n: number): SpectrumView {
  const size = Math.min(n, 256);
  const f = n / size;
  const logs = new Float64Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let m = 0;
      for (let dy = 0; dy < f; dy++)
        for (let dx = 0; dx < f; dx++) m = Math.max(m, p[(y * f + dy) * n + x * f + dx]);

      const sx = (x + size / 2) % size;
      const sy = (y + size / 2) % size;
      logs[sy * size + sx] = Math.log10(m + 1e-9);
    }
  }
  const sorted = Float64Array.from(logs).sort();
  const lo = sorted[Math.floor(sorted.length * 0.02)];
  const hi = sorted[Math.floor(sorted.length * 0.999)];
  const gray = new Uint8ClampedArray(size * size);
  for (let i = 0; i < gray.length; i++) gray[i] = (255 * (logs[i] - lo)) / (hi - lo || 1);
  return { size, gray };
}

export interface Peaks {
  n: number;

  grid: number;

  offGrid: { fx: number; fy: number; ratio: number }[];
}

export function findPeaks(p: Float64Array, n: number, threshold = 25): Peaks {
  const peaks: Peaks = { n, grid: 0, offGrid: [] };
  const at = (fx: number, fy: number) => p[((fy + n) % n) * n + ((fx + n) % n)];
  const half = n >> 1;
  const step = n >> 3;
  for (let fy = 2; fy < half - 2; fy++) {
    for (let fx = -half + 3; fx < half - 2; fx++) {
      if (Math.abs(fx) < 2) continue;
      if (fx * fx + fy * fy < (n / 32) ** 2) continue;
      const v = at(fx, fy);
      let isMax = true;
      const ring: number[] = [];
      for (let dy = -3; dy <= 3 && isMax; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const w = at(fx + dx, fy + dy);
          if (Math.max(Math.abs(dx), Math.abs(dy)) <= 1) {
            if (w > v) {
              isMax = false;
              break;
            }
          } else ring.push(w);
        }
      }
      if (!isMax) continue;
      const ratio = v / (median(ring) + 1e-12);
      if (ratio < threshold) continue;
      const near = (f: number) => Math.abs(f - Math.round(f / step) * step) <= 1;
      if (near(fx) || near(fy)) peaks.grid++;
      else peaks.offGrid.push({ fx, fy, ratio });
    }
  }
  peaks.offGrid.sort((a, b) => b.ratio - a.ratio);
  return peaks;
}

export function spectralEvidence(
  px: Pixels,
  lossless: boolean,
): { evidence: Evidence[]; view?: SpectrumView } {
  const evidence: Evidence[] = [];
  const minSide = Math.min(px.width, px.height);
  if (minSide < 128) return { evidence };
  const n = Math.min(512, 2 ** Math.floor(Math.log2(minSide)));
  const p = powerSpectrum(residual(crop(px, n, -1), n), n);
  const view = makeView(p, n);
  const peaks = findPeaks(p, n);

  if (peaks.offGrid.length >= 4) {
    const top = peaks.offGrid.slice(0, 5).map((k) => `(${k.fx}, ${k.fy}) ×${k.ratio.toFixed(0)}`);

    evidence.push({
      id: 'spec-peaks',
      category: 'statistical',
      title: `周期的な模様 (孤立スペクトルピーク ${peaks.offGrid.length} 個)`,
      detail:
        `高域残差のスペクトルに、周囲の 25 倍以上の鋭いピークがあります。画像の中に、決まった間隔で繰り返す模様があることを示します。周波数領域の透かしや拡大処理の痕でも現れますが、` +
        `検証では実写のほうに多く見られました (カメラの写真の 14% に対し、Gemini・GPT-4o の出力では 3〜5%)。手すり・窓・布地・網点などの被写体が主な原因とみられるので、判定には使いません。上位: ${top.join(', ')}`,
      strength: 'info',
      direction: 'neutral',
    });
  }
  if (peaks.grid >= 4) {
    evidence.push({
      id: 'spec-grid',
      category: 'statistical',
      title: `8 ピクセル周期のグリッド痕 (${peaks.grid} ピーク)`,
      detail: lossless
        ? '可逆形式なのに 8px 周期の規則的な痕跡があります。潜在拡散モデル (VAE の 8 倍アップサンプル) の特徴ですが、過去に JPEG 圧縮された画像でも現れます。'
        : '8px 周期の痕跡があります。JPEG のブロックノイズで説明できるため、判定には使いません。',
      strength: lossless ? 'weak' : 'info',
      direction: lossless ? 'ai' : 'neutral',
    });
  }

  return { evidence, view };
}

const AI_SIZES = new Set([
  '512x512',
  '768x768',
  '1024x1024',
  '2048x2048',
  '1024x1536',
  '1536x1024',
  '1024x1792',
  '1792x1024',
  '832x1216',
  '1216x832',
  '896x1152',
  '1152x896',
  '768x1344',
  '1344x768',
  '640x1536',
  '1536x640',
  '1408x768',
  '768x1408',
  '1248x832',
  '832x1248',
  '1184x864',
  '864x1184',
  '928x1120',
  '1120x928',
  '1456x816',
  '816x1456',
  '2816x1536',
  '1536x2816',
  '512x768',
  '768x512',
]);

export function sizeEvidence(width: number, height: number): Evidence[] {
  if (!AI_SIZES.has(`${width}x${height}`)) return [];
  return [
    {
      id: 'size-typical',
      category: 'statistical',
      title: `生成 AI に典型的な解像度 (${width}×${height})`,
      detail: '画像生成モデルの標準出力サイズと一致します。単独では根拠になりません。',
      strength: 'weak',
      direction: 'ai',
    },
  ];
}
