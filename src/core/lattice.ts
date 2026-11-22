import type { Evidence, Pixels } from './types';

const P = 16;
const SUB = 8;
const TILE = 64;

export function gaussianBlur(src: Float64Array, w: number, h: number, sigma: number): Float64Array {
  const r = Math.ceil(sigma * 3);
  const k = Float64Array.from({ length: 2 * r + 1 }, (_, i) =>
    Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)),
  );
  const sum = k.reduce((a, b) => a + b, 0);
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float64Array(w * h);
  const out = new Float64Array(w * h);

  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      if (x >= r && x < w - r) {
        for (let i = -r; i <= r; i++) s += k[i + r] * src[o + x + i];
      } else {
        for (let i = -r; i <= r; i++) s += k[i + r] * src[o + Math.min(w - 1, Math.max(0, x + i))];
      }
      tmp[o + x] = s;
    }
  }

  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let i = -r; i <= r; i++) {
      const src2 = Math.min(h - 1, Math.max(0, y + i)) * w;
      const kk = k[i + r];
      for (let x = 0; x < w; x++) out[o + x] += kk * tmp[src2 + x];
    }
  }
  return out;
}

export function latticeCorrelation(px: Pixels): number | undefined {
  if (px.width < 384 || px.height < 384) return undefined;

  const w = Math.min(px.width, 2048);
  const h = Math.min(px.height, 2048);
  const data = px.data;
  const luma = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * px.width + x) * 4;
      luma[y * w + x] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
  }
  const blur = gaussianBlur(luma, w, h, 2);
  const sum = [new Float64Array(P * P), new Float64Array(P * P)];
  const cnt = [new Float64Array(P * P), new Float64Array(P * P)];
  const H = h - (h % P);
  const W = w - (w % P);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const r = Math.max(-4, Math.min(4, luma[y * w + x] - blur[y * w + x]));
      const g = (Math.floor(y / TILE) + Math.floor(x / TILE)) & 1;
      const k = (y % P) * P + (x % P);
      sum[g][k] += r;
      cnt[g][k]++;
    }
  }
  const tpl = sum.map((s, g) => {
    const t = s.map((v, k) => v / Math.max(1, cnt[g][k]));

    const base = new Float64Array(SUB * SUB);
    for (let k = 0; k < P * P; k++)
      base[(Math.floor(k / P) % SUB) * SUB + (k % SUB)] += t[k] / (P / SUB) ** 2;
    return t.map((v, k) => v - base[(Math.floor(k / P) % SUB) * SUB + (k % SUB)]);
  });
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let k = 0; k < P * P; k++) {
    ab += tpl[0][k] * tpl[1][k];
    aa += tpl[0][k] ** 2;
    bb += tpl[1][k] ** 2;
  }
  return aa > 1e-12 && bb > 1e-12 ? ab / Math.sqrt(aa * bb) : 0;
}

export function latticeEvidence(px: Pixels): Evidence[] {
  const c = latticeCorrelation(px);
  if (c === undefined || c < 0.7) return [];
  return [
    {
      id: 'lattice-16',
      category: 'statistical',
      title: `16 ピクセル周期の格子成分 (一致度 ${c.toFixed(2)})`,
      detail:
        '画像を 2 群に分けて高域残差を 16×16 に畳み込むと、両群で同じパターンが現れます (JPEG の 8px 格子は除外済み)。生成モデルの描画処理が残す固定パターンと整合しますが、SynthID そのものの検出ではありません。' +
        '検証でこの特徴 (一致度 0.7 以上) が出た割合は、他社の生成 AI (ComfyUI の作例) で 44%、Gemini の出力で 21%、GPT-4o の出力で 7% に対し、カメラの写真で 4%・公開テスト画像で 5% でした。' +
        '実写でも 20 枚に 1 枚ほどは出る (スマートフォンの合成処理・動画や HEIC 由来のブロック・文書や格子模様など) ので、これだけでは AI 生成とは言えません。',
      strength: 'weak',
      direction: 'ai',
    },
  ];
}
