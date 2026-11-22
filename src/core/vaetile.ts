import { gaussianBlur } from './lattice';
import type { Evidence, Pixels } from './types';
import { VAE_FAMILIES, VAE_NULL, type VaeFamily } from './vaetiledata';

const P = 8;
const N = P * P;

const MAX_SIDE = 2048;
const MIN_SIDE = 256;
const SIGMA = 1.5;
const CLIP = 2;

const MIX: readonly (readonly [number, number, number])[] = [
  [0.299, 0.587, 0.114],
  [-0.169, -0.331, 0.5],
  [0.5, -0.419, -0.081],
];

export const VAE_LEVELS = { moderate: 0.55, strong: 0.65 } as const;

export const ORIENT_MARGIN = 0.05;

export interface VaeTiles {
  tiles: [Float64Array, Float64Array, Float64Array];

  blocks: number;
}

export function vaeTiles(px: Pixels): VaeTiles | undefined {
  const w = Math.min(px.width, MAX_SIDE) & ~(P - 1);
  const h = Math.min(px.height, MAX_SIDE) & ~(P - 1);
  if (w < MIN_SIDE || h < MIN_SIDE) return undefined;
  const data = px.data;
  const plane = new Float64Array(w * h);
  const r = new Float64Array(N);
  const tiles: Float64Array[] = [];
  let blocks = 0;
  for (const [a, b, c] of MIX) {
    for (let y = 0; y < h; y++) {
      let i = y * px.width * 4;
      const o = y * w;
      for (let x = 0; x < w; x++, i += 4)
        plane[o + x] = a * data[i] + b * data[i + 1] + c * data[i + 2];
    }
    const blur = gaussianBlur(plane, w, h, SIGMA);
    const tile = new Float64Array(N);
    let used = 0;
    for (let by = 0; by < h; by += P) {
      for (let bx = 0; bx < w; bx += P) {
        let v = 0;
        for (let j = 0; j < P; j++) {
          const o = (by + j) * w + bx;
          for (let i = 0; i < P; i++) {
            const d = Math.max(-CLIP, Math.min(CLIP, plane[o + i] - blur[o + i]));
            r[j * P + i] = d;
            v += d * d;
          }
        }

        if (v <= 1e-7) continue;
        for (let k = 0; k < N; k++) tile[k] += r[k];
        used++;
      }
    }
    let mean = 0;
    if (used > 0) for (let k = 0; k < N; k++) mean += tile[k] /= used;
    mean /= N;
    for (let k = 0; k < N; k++) tile[k] -= mean;
    tiles.push(tile);
    blocks = Math.max(blocks, used);
  }
  return { tiles: tiles as VaeTiles['tiles'], blocks };
}

function unit(t: ArrayLike<number>): Float64Array {
  const out = new Float64Array(N);
  let m = 0;
  for (let k = 0; k < N; k++) m += t[k];
  m /= N;
  let s = 0;
  for (let k = 0; k < N; k++) {
    out[k] = t[k] - m;
    s += out[k] * out[k];
  }
  s = Math.sqrt(s);
  if (s > 1e-12) for (let k = 0; k < N; k++) out[k] /= s;
  else out.fill(0);
  return out;
}

function orient(t: Float64Array, o: number): Float64Array {
  if (o === 0) return t;
  const out = new Float64Array(N);
  for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
      let sy = o & 4 ? x : y;
      let sx = o & 4 ? y : x;
      if (o & 1) sx = P - 1 - sx;
      if (o & 2) sy = P - 1 - sy;
      out[y * P + x] = t[sy * P + sx];
    }
  }
  return out;
}

export interface VaeScore {
  score: number;

  dx: number;
  dy: number;

  orientation: number;

  channels: [number, number, number];
}

export function scoreVaeTiles(
  tiles: VaeTiles['tiles'],
  template: readonly (readonly number[])[],
  orientations: 1 | 8 = 1,
  skipIdentity = false,
  lumaOnly = false,
): VaeScore {
  const a = tiles.map(unit);
  const base = template.map(unit);
  let best: VaeScore = { score: -Infinity, dx: 0, dy: 0, orientation: 0, channels: [0, 0, 0] };
  for (let o = skipIdentity ? 1 : 0; o < orientations; o++) {
    const b = base.map((t) => orient(t, o));
    for (let dy = 0; dy < P; dy++) {
      for (let dx = 0; dx < P; dx++) {
        const cs: [number, number, number] = [0, 0, 0];
        for (let c = 0; c < 3; c++) {
          let s = 0;
          for (let y = 0; y < P; y++) {
            const ty = ((y + dy) % P) * P;
            for (let x = 0; x < P; x++) s += a[c][y * P + x] * b[c][ty + ((x + dx) % P)];
          }
          cs[c] = s;
        }
        const score = lumaOnly ? cs[0] : (cs[0] + cs[1] + cs[2]) / 3;
        if (score > best.score) best = { score, dx, dy, orientation: o, channels: cs };
      }
    }
  }
  return best;
}

export interface VaeMatch extends VaeScore {
  family: VaeFamily;
  level: 'none' | 'moderate' | 'strong';
}

export const vaeLevels = (f: VaeFamily): { moderate: number; strong: number } =>
  f.levels ?? VAE_LEVELS;

function levelOf(s: VaeScore, f: VaeFamily): VaeMatch['level'] {
  const margin = s.orientation === 0 ? 0 : ORIENT_MARGIN;
  const lv = vaeLevels(f);
  return s.score >= lv.strong + margin
    ? 'strong'
    : s.score >= lv.moderate + margin
      ? 'moderate'
      : 'none';
}

export function matchVaeFamilies(
  tiles: VaeTiles['tiles'],
  families: readonly VaeFamily[] = VAE_FAMILIES,
): VaeMatch | undefined {
  const rank = { none: 0, moderate: 1, strong: 2 } as const;
  const over = (m: VaeMatch) => m.score - vaeLevels(m.family).moderate;
  const pick = (orientations: 1 | 8, skipIdentity: boolean) =>
    families
      .map((family): VaeMatch => {
        const s = [family.tiles, ...(family.variants ?? [])]
          .map((t) => scoreVaeTiles(tiles, t, orientations, skipIdentity, family.lumaOnly))
          .reduce((best, q) => (q.score > best.score ? q : best));
        return { ...s, family, level: levelOf(s, family) };
      })
      .sort((p, q) => rank[q.level] - rank[p.level] || over(q) - over(p))[0];
  const upright = pick(1, false);
  if (!upright || upright.level !== 'none') return upright;
  const turned = pick(8, true);
  return turned.level !== 'none' ? turned : upright;
}

const ORIENT_NAME = [
  '',
  '左右反転',
  '上下反転',
  '180° 回転',
  '90° 回転 + 反転',
  '90° 回転',
  '90° 回転',
  '90° 回転 + 反転',
];

export function vaeTileEvidence(px: Pixels, lossless: boolean, jpeg = false): Evidence[] {
  const families = lossless ? VAE_FAMILIES : jpeg ? VAE_FAMILIES.filter((f) => f.lumaOnly) : [];
  if (families.length === 0) return [];
  const t = vaeTiles(px);
  if (!t || t.blocks < 512) return [];
  const best = matchVaeFamilies(t.tiles, families);
  if (!best || best.level === 'none') return [];
  const f = best.family;
  const shifted = best.dx !== 0 || best.dy !== 0;
  const turned = best.orientation !== 0;
  const fix = (v: number) => v.toFixed(2);
  if (f.lumaOnly) return [lumaEvidence(best, t.blocks)];
  return [
    {
      id: `vaetile-${f.key}`,
      category: 'watermark',
      title: `${f.name} の復号器の指紋と一致 (一致度 ${fix(best.score)})`,
      detail:
        `この画像には 8 ピクセル周期のごく弱い固定パターンがあり、その形が ${f.name} の復号器 (VAE) のものと一致しました ` +
        `(一致度 ${fix(best.score)}。輝度 ${fix(best.channels[0])}・色差 Cb ${fix(best.channels[1])}・Cr ${fix(best.channels[2])} の平均)。` +
        '画像生成 AI の多くは、小さな潜在表現を復号器で 8 倍に拡大して画像にします。そのとき 8×8 の升目の中の位置ごとに決まった偏りが残り、その形は復号器ごとに違います。' +
        `この指紋を持たない対照 ${VAE_NULL.count.toLocaleString('en-US')} 枚 (写真・ほかの生成 AI の画像・網点やドット絵などの周期的な模様) での最大は ${fix(VAE_NULL.max)} で、` +
        `${fix(VAE_LEVELS.moderate)} 以上を「疑いあり」、${fix(VAE_LEVELS.strong)} 以上を「可能性が高い」としています。` +
        `この復号器を使うもの: ${f.models}。指紋の出どころ: ${f.basis}。` +
        (shifted
          ? `升目の位置が横 ${best.dx}・縦 ${best.dy} ピクセルずれているので、元の画像から切り抜かれています (または余白が足されています)。`
          : '') +
        (turned
          ? `元の向きでは一致せず、${ORIENT_NAME[best.orientation]}した向きで一致しました (この場合はしきい値を ${fix(ORIENT_MARGIN)} 高くしています)。`
          : '') +
        'メタデータを消しても残る指紋ですが、JPEG などの非可逆圧縮や拡大・縮小では消えます (無劣化で原寸の画像でだけ使えます)。' +
        (f.passthrough === true
          ? '実写をこの復号器に通しただけの画像 (img2img・インペイントなど) にも同じ指紋が付くことを、復号器を実際に動かして確かめています。'
          : f.passthrough === false
            ? '実写をこの復号器に通しただけの画像には、この指紋は出ません (復号器を実際に動かして確かめました)。生成された部分に現れる指紋です。'
            : '実写をこの系統のモデルで加工した画像 (img2img・インペイント) にも、同じ指紋が付く可能性があります。') +
        'SynthID の検出ではありません。',
      strength: best.level === 'strong' ? 'strong' : 'moderate',
      direction: 'ai',
      provider: f.provider,
      raw: `score=${best.score.toFixed(3)} dx=${best.dx} dy=${best.dy} orientation=${best.orientation} Y=${best.channels[0].toFixed(3)} Cb=${best.channels[1].toFixed(3)} Cr=${best.channels[2].toFixed(3)} blocks=${t.blocks}`,
    },
  ];
}

function lumaEvidence(best: VaeMatch, blocks: number): Evidence {
  const f = best.family;
  const lv = vaeLevels(f);
  const fix = (v: number) => v.toFixed(2);
  const shifted = best.dx !== 0 || best.dy !== 0;
  const turned = best.orientation !== 0;
  return {
    id: `vaetile-${f.key}`,
    category: 'watermark',
    title: `${f.name} の復号器の指紋と一致 (輝度の一致度 ${fix(best.score)})`,
    detail:
      `この画像の輝度には 8 ピクセル周期のごく弱い固定パターンがあり、その形が ${f.name} の画像に共通するものと一致しました (一致度 ${fix(best.score)}。1 で完全に一致)。` +
      '画像生成 AI の多くは、小さな潜在表現を復号器で 8 倍に拡大して画像にします。そのとき 8×8 の升目の中の位置ごとに決まった偏りが残り、その形は復号器ごとに違います。' +
      `${f.name} の API は JPEG で画像を返すので、色差の成分は JPEG の升目の模様 (どの JPEG 画像にも出るもの) と区別できません。そこで、JPEG では再現されない輝度の成分だけを照合しています。` +
      `この指紋を持たない対照 ${(f.nullCount ?? VAE_NULL.count).toLocaleString('en-US')} 枚 (写真・JPEG の写真・ほかの生成 AI の画像・その JPEG 圧縮版) での輝度の一致度の最大は ${fix(f.nullMax ?? VAE_NULL.max)} で、` +
      `${fix(lv.moderate)} 以上を「疑いあり」、${fix(lv.strong)} 以上を「可能性が高い」としています。` +
      `この指紋を持つもの: ${f.models}。指紋の出どころ: ${f.basis}。` +
      (shifted
        ? `升目の位置が横 ${best.dx}・縦 ${best.dy} ピクセルずれているので、元の画像から切り抜かれています (または余白が足されています)。`
        : '') +
      (turned
        ? `元の向きでは一致せず、${ORIENT_NAME[best.orientation]}した向きで一致しました (この場合はしきい値を ${fix(ORIENT_MARGIN)} 高くしています)。`
        : '') +
      'メタデータを消しても残る指紋ですが、拡大・縮小や強い再圧縮では消えます。SynthID の検出ではありません。',
    strength: best.level === 'strong' ? 'strong' : 'moderate',
    direction: 'ai',
    provider: f.provider,
    raw: `score(Y)=${best.score.toFixed(3)} dx=${best.dx} dy=${best.dy} orientation=${best.orientation} Cb=${best.channels[1].toFixed(3)} Cr=${best.channels[2].toFixed(3)} blocks=${blocks}`,
  };
}
