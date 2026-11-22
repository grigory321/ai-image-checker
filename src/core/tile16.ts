import { gaussianBlur } from './lattice';
import { TILE16_FAMILIES, type Tile16Family } from './tile16data';
import type { Evidence, Pixels } from './types';

const P = 16;
const N = P * P;

const MAX_SIDE = 2048;
const MIN_SIDE = 384;
const SIGMA = 2;
const CLIP = 2;

export const TILE16_STRENGTH_MIN = 3;

export interface Tile16 {
  tile: Float64Array;

  strength: number;

  blocks: number;
}

export function tile16(px: Pixels): Tile16 | undefined {
  const w = Math.min(px.width, MAX_SIDE) & ~(P - 1);
  const h = Math.min(px.height, MAX_SIDE) & ~(P - 1);
  if (w < MIN_SIDE || h < MIN_SIDE) return undefined;
  const data = px.data;
  const plane = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    let i = y * px.width * 4;
    const o = y * w;
    for (let x = 0; x < w; x++, i += 4)
      plane[o + x] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  const blur = gaussianBlur(plane, w, h, SIGMA);
  const sum = new Float64Array(N);
  let total = 0;
  let totalSq = 0;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    const row = (y & (P - 1)) * P;
    for (let x = 0; x < w; x++) {
      const v = Math.max(-CLIP, Math.min(CLIP, plane[o + x] - blur[o + x]));
      sum[row + (x & (P - 1))] += v;
      total += v;
      totalSq += v * v;
    }
  }
  const blocks = (w / P) * (h / P);
  const tile = new Float64Array(N);

  for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
      const y2 = (y + 8) & (P - 1);
      const x2 = (x + 8) & (P - 1);
      tile[y * P + x] =
        (sum[y * P + x] -
          (sum[y * P + x] + sum[y2 * P + x] + sum[y * P + x2] + sum[y2 * P + x2]) / 4) /
        blocks;
    }
  }
  let energy = 0;
  for (let i = 0; i < N; i++) energy += tile[i] * tile[i];
  const pixels = w * h;
  const variance = totalSq / pixels - (total / pixels) ** 2;

  const strength = variance > 0 ? energy / N / ((variance / blocks) * 0.75) : 0;
  const norm = Math.sqrt(energy);
  if (norm > 0) for (let i = 0; i < N; i++) tile[i] /= norm;
  return { tile, strength, blocks };
}

export interface Tile16Match {
  family: Tile16Family;

  score: number;

  dx: number;
  dy: number;
  level: 'none' | 'moderate' | 'strong';
}

const templates = new WeakMap<Tile16Family, Float64Array>();
function unit(f: Tile16Family): Float64Array {
  let t = templates.get(f);
  if (!t) {
    t = Float64Array.from(f.tile);
    let e = 0;
    for (let i = 0; i < N; i++) e += t[i] * t[i];
    const n = Math.sqrt(e) || 1;
    for (let i = 0; i < N; i++) t[i] /= n;
    templates.set(f, t);
  }
  return t;
}

export function scoreTile16(tile: Float64Array, f: Tile16Family): Tile16Match {
  const tpl = unit(f);
  let aligned = 0;
  for (let i = 0; i < N; i++) aligned += tile[i] * tpl[i];
  let best = { score: aligned, dx: 0, dy: 0 };
  for (let dy = 0; dy < P; dy++) {
    for (let dx = 0; dx < P; dx++) {
      if (dx === 0 && dy === 0) continue;

      let s = 0;
      for (let y = 0; y < P; y++) {
        const row = ((y + dy) & (P - 1)) * P;
        for (let x = 0; x < P; x++) s += tile[y * P + x] * tpl[row + ((x + dx) & (P - 1))];
      }
      if (s > best.score) best = { score: s, dx, dy };
    }
  }
  const levelOf = (score: number, margin: number): Tile16Match['level'] =>
    score >= f.levels.strong + margin
      ? 'strong'
      : score >= f.levels.moderate + margin
        ? 'moderate'
        : 'none';
  const plain = levelOf(aligned, 0);

  if (plain !== 'none' || (best.dx === 0 && best.dy === 0))
    return { family: f, score: aligned, dx: 0, dy: 0, level: plain };
  return { family: f, ...best, level: levelOf(best.score, f.shiftMargin) };
}

export function matchTile16(
  tile: Float64Array,
  families: readonly Tile16Family[] = TILE16_FAMILIES,
): Tile16Match | undefined {
  const rank = { strong: 2, moderate: 1, none: 0 } as const;
  let best: Tile16Match | undefined;
  for (const f of families) {
    const m = scoreTile16(tile, f);
    if (
      !best ||
      rank[m.level] > rank[best.level] ||
      (rank[m.level] === rank[best.level] && m.score > best.score)
    )
      best = m;
  }
  return best;
}

export function tile16Evidence(px: Pixels): Evidence[] {
  const t = tile16(px);
  if (!t || t.strength < TILE16_STRENGTH_MIN) return [];
  const best = matchTile16(t.tile);
  if (!best || best.level === 'none') return [];
  const f = best.family;
  const shifted = best.dx !== 0 || best.dy !== 0;
  const fix = (v: number) => v.toFixed(2);
  const lv = {
    moderate: f.levels.moderate + (shifted ? f.shiftMargin : 0),
    strong: f.levels.strong + (shifted ? f.shiftMargin : 0),
  };
  return [
    {
      id: `vaetile-${f.key}16`,
      category: 'watermark',
      title: `${f.name} の画像に共通する 16 画素周期の指紋と一致 (一致度 ${fix(best.score)})`,
      detail:
        `この画像の輝度には 16 画素周期のごく弱い固定パターンがあり、その形が ${f.name} の画像に共通するものと一致しました (一致度 ${fix(best.score)}。1 で完全に一致。パターンの強さは、ノイズだけの場合の ${t.strength.toFixed(1)} 倍)。` +
        '画像生成 AI の一部は、画像を 16×16 画素のまとまりごとに処理します。そのとき、升目の中の位置ごとに決まった偏りが残り、その形はモデルごとに違います。' +
        '16 画素周期の成分のうち、JPEG の升目 (8×8 画素) と重ならない成分だけを照合しているので、JPEG や WebP で保存し直された画像でも調べられます。' +
        `この指紋を持たない画像 ${f.nullCount.toLocaleString('en-US')} 枚 (写真・ほかの生成 AI の画像と、その JPEG 圧縮版) での一致度の最大は、升目の位置がそのままの場合で ${fix(f.nullMax)}、切り抜きを仮定して 256 通りのずれを試した場合で ${fix(f.nullShiftedMax)} です。` +
        `${fix(lv.moderate)} 以上を「疑いあり」、${fix(lv.strong)} 以上を「可能性が高い」としています${shifted ? ' (升目の位置がずれている場合の基準)' : ''}。` +
        `指紋の出どころ: ${f.basis}。` +
        (f.key === 'flux11pro'
          ? '同じ形は、HiDream-I1 の画像の一部 (公開データの 130 枚中 7 枚) にも出ます。'
          : '') +
        (shifted
          ? `升目の位置が横 ${best.dx}・縦 ${best.dy} 画素ずれているので、元の画像から切り抜かれています (または余白が足されています)。`
          : '') +
        'メタデータを消しても残る指紋ですが、拡大・縮小されると消え、強い再圧縮やぼかしでは弱まります。指紋が見つからないことは、このモデルの画像でないことを意味しません。' +
        '1 つの公開データから求めた指紋なので、モデルの更新や出力の設定 (大きさ・縦横比) によっては、形が違う可能性があります。SynthID の検出ではありません。',
      strength: best.level === 'strong' ? 'strong' : 'moderate',
      direction: 'ai',
      provider: f.provider,
      raw: `score=${best.score.toFixed(3)} dx=${best.dx} dy=${best.dy} strength=${t.strength.toFixed(1)} blocks=${t.blocks}`,
    },
  ];
}
