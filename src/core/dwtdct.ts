import type { Evidence, Pixels } from './types';

const SCALE = 36;
const BLOCK = 4;

const bytesToBits = (s: string): number[] =>
  [...s].flatMap((ch) => Array.from({ length: 8 }, (_, k) => (ch.charCodeAt(0) >> (7 - k)) & 1));

const SD = 'Stable Diffusion 系';

export const KNOWN_WATERMARKS: { name: string; desc: string; provider: string; bits: number[] }[] =
  [
    {
      name: 'Stable Diffusion XL',
      desc: 'SDXL 公式実装 / diffusers の StableDiffusionXLWatermarker が埋め込む 48bit 固定パターン',
      provider: SD,
      bits: [...'101100111110110010010000011110111011000110011110'].map(Number),
    },
    {
      name: 'Stable Diffusion v1',
      desc: 'CompVis/stable-diffusion 公式スクリプトが埋め込む "StableDiffusionV1"',
      provider: SD,
      bits: bytesToBits('StableDiffusionV1'),
    },
    {
      name: 'Stable Diffusion v2',
      desc: 'Stability-AI/stablediffusion 公式スクリプトが埋め込む "SDV2"',
      provider: SD,
      bits: bytesToBits('SDV2'),
    },
    {
      name: 'FLUX (Black Forest Labs の公式コード)',
      desc: 'black-forest-labs/flux の公式コードが、画像を保存するときに埋め込む 46bit 固定パターン',
      provider: 'Black Forest Labs (FLUX)',
      bits: [...'1010101111111010000111100111001111010100101110'].map(Number),
    },
  ];

const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

function uChannel(px: Pixels): { u: Float32Array; w: number; h: number } {
  const w = px.width - (px.width % 4);

  const h = Math.min(px.height - (px.height % 4), 2048);
  const u = new Float32Array(w * h);
  const d = px.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * px.width + x) * 4;
      const Y = clamp8(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      u[y * w + x] = clamp8(0.492 * (d[i + 2] - Y) + 128);
    }
  }
  return { u, w, h };
}

export type WmMethod = 'dwtDct' | 'dwtDctSvd';

interface BlockInfo {
  num: number;

  x0: number;
  y0: number;

  v: Float64Array;
}

function forEachBlock(u: Float32Array, w: number, h: number, fn: (b: BlockInfo) => void): void {
  const cw = w >> 1;
  const ch = h >> 1;
  const v = new Float64Array(BLOCK * BLOCK);
  let num = 0;
  for (let by = 0; by < Math.floor(ch / BLOCK); by++) {
    for (let bx = 0; bx < Math.floor(cw / BLOCK); bx++) {
      for (let k = 0; k < BLOCK * BLOCK; k++) {
        const i = 2 * (by * BLOCK + (k >> 2)) * w + 2 * (bx * BLOCK + (k & 3));
        v[k] = (u[i] + u[i + 1] + u[i + w] + u[i + w + 1]) / 2;
      }
      fn({ num: num++, x0: bx * BLOCK, y0: by * BLOCK, v });
    }
  }
}

function maxPos(v: Float64Array): number {
  let pos = 1;
  for (let k = 2; k < 16; k++) if (Math.abs(v[k]) > Math.abs(v[pos])) pos = k;
  return pos;
}

function topSingular(v: Float64Array): { s: number; left: number[]; right: number[] } {
  const m = new Float64Array(16);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      for (let k = 0; k < 4; k++) m[i * 4 + j] += v[k * 4 + i] * v[k * 4 + j];
  let r = [0.5, 0.5, 0.5, 0.5];
  for (let it = 0; it < 16; it++) {
    const n = [0, 1, 2, 3].map(
      (i) => m[i * 4] * r[0] + m[i * 4 + 1] * r[1] + m[i * 4 + 2] * r[2] + m[i * 4 + 3] * r[3],
    );
    const len = Math.hypot(...n);
    if (len < 1e-12) break;
    r = n.map((x) => x / len);
  }
  const bv = [0, 1, 2, 3].map(
    (k) => v[k * 4] * r[0] + v[k * 4 + 1] * r[1] + v[k * 4 + 2] * r[2] + v[k * 4 + 3] * r[3],
  );
  const s = Math.hypot(...bv);
  return { s, left: bv.map((x) => (s > 1e-12 ? x / s : 0)), right: r };
}

export function blockBits(px: Pixels, method: WmMethod = 'dwtDct'): Uint8Array {
  const { u, w, h } = uChannel(px);
  const out: number[] = [];
  forEachBlock(u, w, h, ({ v }) => {
    const val = method === 'dwtDct' ? Math.abs(v[maxPos(v)]) : topSingular(v).s;
    out.push(val % SCALE > SCALE / 2 ? 1 : 0);
  });
  return Uint8Array.from(out);
}

export function bitMeans(blocks: Uint8Array, len: number): Float64Array {
  const sum = new Float64Array(len);
  const cnt = new Float64Array(len);
  for (let i = 0; i < blocks.length; i++) {
    sum[i % len] += blocks[i];
    cnt[i % len]++;
  }
  return sum.map((s, i) => (cnt[i] ? s / cnt[i] : 0.5));
}

export function encodeDwtDct(px: Pixels, bits: number[], method: WmMethod = 'dwtDct'): Pixels {
  const { u, w, h } = uChannel(px);
  const delta = new Float32Array(w * h);
  const quant = (a: number, bit: number) => (Math.floor(a / SCALE) + 0.25 + 0.5 * bit) * SCALE;
  forEachBlock(u, w, h, ({ num, x0, y0, v }) => {
    const bit = bits[num % bits.length];
    const dA = new Float64Array(16);
    if (method === 'dwtDct') {
      const pos = maxPos(v);
      const q = quant(Math.abs(v[pos]), bit);
      dA[pos] = (v[pos] >= 0 ? q : -q) - v[pos];
    } else {
      const { s, left, right } = topSingular(v);
      const ds = quant(s, bit) - s;
      for (let k = 0; k < 16; k++) dA[k] = ds * left[k >> 2] * right[k & 3];
    }
    for (let k = 0; k < 16; k++) {
      if (!dA[k]) continue;
      const i = 2 * (y0 + (k >> 2)) * w + 2 * (x0 + (k & 3));

      for (const o of [0, 1, w, w + 1]) delta[i + o] = dA[k] / 2;
    }
  });
  const out = new Uint8ClampedArray(px.data);
  const d = px.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * px.width + x) * 4;
      const Y = clamp8(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      const V = clamp8(0.877 * (d[i] - Y) + 128);
      const U = clamp8(u[y * w + x] + delta[y * w + x]);
      out[i] = clamp8(Y + 1.14 * (V - 128));
      out[i + 1] = clamp8(Y - 0.395 * (U - 128) - 0.581 * (V - 128));
      out[i + 2] = clamp8(Y + 2.032 * (U - 128));
    }
  }
  return { width: px.width, height: px.height, data: out };
}

function bitsToText(bits: number[]): string {
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(bits.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0));
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');
  const printable = bytes.every((b) => b >= 0x20 && b < 0x7f);
  return printable ? `"${String.fromCharCode(...bytes)}" (${hex})` : hex;
}

export function balancedMatch(blocks: Uint8Array, bits: number[]): number {
  const c = [0, 0, 0, 0];
  for (let i = 0; i < blocks.length; i++) c[bits[i % bits.length] * 2 + blocks[i]]++;
  return (c[0] / (c[0] + c[1] || 1) + c[3] / (c[2] + c[3] || 1)) / 2;
}

function methodEvidence(px: Pixels, method: WmMethod): Evidence[] {
  const blocks = blockBits(px, method);
  const algo = `invisible-watermark (${method})`;
  const n = blocks.length;
  const best = KNOWN_WATERMARKS.map((k) => ({ k, match: balancedMatch(blocks, k.bits) })).sort(
    (a, b) => b.match - a.match,
  )[0];
  const pct = (best.match * 100).toFixed(1);
  const stat = `ブロック一致率 ${pct}% (${n.toLocaleString()} ブロック。透かし無しなら約 50%、無劣化の透かしで 75〜80%)`;
  if (best.match >= 0.5 + Math.max(0.15, 8 / Math.sqrt(n))) {
    return [
      {
        id: `${method.toLowerCase()}-known`,
        provider: best.k.provider,
        category: 'watermark',
        title: `不可視透かしを検出: ${best.k.name}`,
        detail: `${algo} の既知パターンと一致しました。${stat}。${best.k.desc}。`,
        strength: 'definitive',
        direction: 'ai',
      },
    ];
  }

  for (const len of [32, 48, 64, 128, 136]) {
    if (n / len < 24) continue;
    const means = bitMeans(blocks, len);
    const sorted = Array.from(means).sort((a, b) => a - b);
    let gap = 0;
    let cut = 0;
    for (let i = 1; i < len; i++) {
      if (sorted[i] - sorted[i - 1] > gap) {
        gap = sorted[i] - sorted[i - 1];
        cut = i;
      }
    }
    const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    if (gap < 0.15 || Math.min(cut, len - cut) < len * 0.15) continue;
    if (avg(sorted.slice(cut)) - avg(sorted.slice(0, cut)) < 0.4) continue;
    const threshold = (sorted[cut] + sorted[cut - 1]) / 2;
    return [
      {
        id: `${method.toLowerCase()}-unknown`,
        category: 'watermark',
        title: `不可視透かしを検出 (未知のペイロード, ${len}bit)`,
        detail: `${algo} 形式の量子化パターンが見つかりましたが、既知の生成 AI のメッセージとは一致しません。`,
        strength: 'moderate',
        direction: 'ai',
        raw: bitsToText(Array.from(means, (m) => (m > threshold ? 1 : 0))),
      },
    ];
  }
  if (best.match >= 0.5 + Math.max(0.06, 4 / Math.sqrt(n))) {
    return [
      {
        id: `${method.toLowerCase()}-partial`,
        category: 'watermark',
        title: `不可視透かしの痕跡 (劣化あり): ${best.k.name} に類似`,
        detail: `${stat}。JPEG 圧縮やリサイズで劣化した透かし、または同じ方式で別のメッセージを埋めた透かしの可能性があります。`,
        strength: 'moderate',
        direction: 'ai',
      },
    ];
  }
  return [];
}

const RANK = { definitive: 0, strong: 1, moderate: 2, weak: 3, info: 4 } as const;

export function dwtDctEvidence(px: Pixels): Evidence[] {
  if (px.width * px.height < 256 * 256) return [];

  const all = (['dwtDct', 'dwtDctSvd'] as const)
    .map((m) => methodEvidence(px, m))
    .filter((e) => e.length > 0);
  all.sort((a, b) => RANK[a[0].strength] - RANK[b[0].strength]);
  return all[0] ?? [];
}
