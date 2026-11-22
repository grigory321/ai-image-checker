import {
  CROP_LEVELS,
  type CropTrace,
  JOINT,
  type TiltFit,
  broadbandChance,
  canvasCropTrace,
  carrierTilt,
} from './canvascrop';
import {
  CANVAS_LEVELS,
  type CanvasKey,
  type CanvasMatch,
  NULL_SD,
  ORIENT_LABEL,
  canvasCorrelation,
  canvasEligible,
  canvasKeyQuality,
  canvasLuma,
  canvasLumaOf,
  canvasMatch,
  canvasPartsOf,
  plainLuma,
  resizePlane,
  rotateExpanded,
  rotatePlane,
} from './canvaskey';
import { gaussianBlur } from './lattice';
import { type LatticeTilt, latticeCandidates, latticeTilt, orientPixels } from './openaitile';
import { oneIn, upperTail } from './phasetest';
import { type Region, cropRegion, describeRegion, findRegions } from './panels';
import { centerTurns, flatKey, flatKeyReady, refineTurn, restoreFrame } from './centerturn';
import { findQuad, rectifyQuad } from './quad';
import { type WarpHit, refineWarp, restoreWarp, warpCandidates } from './warpscan';
import {
  LOCK_LEVELS,
  LOCK_MIN_SIDE,
  LOCK_NATIVE_MAX_AREA,
  type LatticeScale,
  type LockTrace,
  pixelLockAngles,
  pixelLockAtScales,
  pixelLockSearch,
  warmLockKey,
} from './pixellock';
import type { Evidence, Pixels } from './types';

const pct = (v: number) => `${Math.round(v * 100)}%`;

const degrees = (rad: number) => (Math.abs(rad) * 180) / Math.PI;

function cropEvidence(k: CanvasKey, t: CropTrace, keys: number, tilt?: TiltFit): Evidence {
  const fit = t.carriers!;
  const bb = t.broadband!;
  const half = k.size / 2;

  const chance = broadbandChance(bb);
  const p = Math.min(1, chance * (t.joint ? JOINT.carrierChance : 1) * keys);
  const sx = bb.sx;
  const sy = fit.sy;
  const cropped = sx < 0.997 || sy < 0.997;
  const padded = sx > 1.003 || sy > 1.003;
  const where = padded
    ? `元の画像のまわりに余白や別の画像が足されているとみられます (元の画像は、この画像の横 ${pct(Math.min(1, 1 / sx))}・縦 ${pct(Math.min(1, 1 / sy))} を占めます)。`
    : cropped
      ? `この画像は、元の画像の横 ${pct(sx)}・縦 ${pct(sy)} の範囲 (左端から ${pct(Math.max(0, bb.x / half))}・上端から ${pct(Math.max(0, bb.y / half))} の位置) を切り抜いたものとみられます。`
      : '画像の枠は元のままか、ごくわずかにずれているだけとみられます。';
  const strength =
    t.level === 'definitive' ? 'definitive' : t.level === 'strong' ? 'strong' : 'moderate';
  const how = tilt
    ? `${degrees(tilt.theta).toFixed(1)}° の回転を戻し、切り抜き・余白を補正して照合`
    : '切り抜き・余白を補正して照合';
  return {
    id: `canvasprint-${k.id}`,
    category: 'watermark',
    title: t.joint
      ? `${k.provider} の生成画像に共通する固定パターンと一致 (${how} / 搬送波 ${fit.zc.toFixed(1)}σ と広帯域成分 ${bb.z.toFixed(1)}σ を合わせて判定)`
      : `${k.provider} の生成画像に共通する固定パターンと一致 (${how} / 広帯域成分 ${bb.z.toFixed(1)}σ・搬送波 ${fit.zc.toFixed(1)}σ)`,
    detail:
      `${k.provider} の生成画像に共通する固定パターンは、決まった周波数の ${k.crop!.carriers.length} 本の正弦波 (搬送波) と、周期を持たない広帯域成分から成ります。` +
      (tilt
        ? `この画像では、搬送波の並びが全体に ${degrees(tilt.theta).toFixed(1)}° 傾いていました (画像が回転されると、搬送波の周波数も同じ角度だけ回ります)。` +
          `そこで、画像を${tilt.theta > 0 ? '反時計回り' : '時計回り'}に ${degrees(tilt.theta).toFixed(1)}° 回して元の向きに戻してから、次の照合を行いました (以下の倍率・位置は、戻した画像でのものです)。`
        : '') +
      '搬送波がそろって現れる倍率から「元の画像の枠に対するこの画像の大きさ」を、搬送波の位相から位置を推定し、その位置で広帯域成分を照合しました。' +
      where +
      `搬送波は、位置を合わせると位相が鍵とそろい (そろい方 ${fit.coherence.toFixed(2)}。1 で完全に一致)、鏡像の周波数にはほとんど電力がありません (搬送波の ${pct(fit.mirror)})。` +
      (t.joint
        ? `広帯域成分は ${bb.z.toFixed(1)}σ で、単独の判定基準 (${CROP_LEVELS.match}σ) には届きません。ただし、この画像で調べた位置・倍率は ${bb.tried} 通りだけなので、パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(chance)} です。` +
          `搬送波の条件 (${fit.zc.toFixed(1)}σ・位相のそろい方・鏡像) を偶然に満たす画像は、対照の実測で 1,000 枚に 1 枚より少なく、搬送波と広帯域成分は周波数の重ならない独立な成分です。` +
          `両方が偶然にそろう確率は約 ${oneIn(p)} と見積もれるので、2 つの証拠を合わせて「一致」と判定しました (水準は「疑いあり」どまりです)。`
        : `そのうえで広帯域成分が ${bb.z.toFixed(1)}σ で一致しました。パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(p)} です (調べた位置・倍率の数を含む)。`) +
      '搬送波だけでは判定していません (市松模様などの規則的な模様でも似た搬送波が現れるため。そうした模様は、鏡像の電力と広帯域成分で区別できます)。' +
      'SynthID の検出器や鍵は公開されていないので、これが SynthID そのものだという確認はできません。',
    strength,
    direction: 'ai',
    provider: k.provider,
    raw:
      (tilt
        ? `回転 ${((tilt.theta * 180) / Math.PI).toFixed(2)}° (傾いた櫛の電力 ${tilt.t.toFixed(0)}, 見えた搬送波 ${tilt.used} 本), `
        : '') +
      `鍵 ${k.id} (${k.count} 枚), 倍率 (${sx.toFixed(4)}, ${sy.toFixed(4)}), 位置 (${bb.x}, ${bb.y}) / ${half}, 櫛の電力 ${t.comb.t.toFixed(0)}, ` +
      `搬送波 ${fit.zc.toFixed(1)}σ (上限なし ${fit.zu.toFixed(1)}σ), 鏡像 ${fit.mirror.toFixed(3)}, 位相のそろい方 ${fit.coherence.toFixed(3)}, ` +
      `広帯域 z = ${bb.z.toFixed(2)} (${bb.blocks} ブロック), 相関のピーク ${bb.peak.toFixed(1)}, 調べた位置 ${bb.tried}`,
  };
}

function whoOf(k: CanvasKey): string {
  return k.generation ? `${k.provider} の生成画像 (${k.generation}) ` : `${k.provider} の生成画像`;
}

interface Turn {
  theta: number;

  t: number;

  by: 'lattice' | 'key';
}

function lockEvidence(k: CanvasKey, t: LockTrace, keys: number, tilt?: Turn, tilts = 1): Evidence {
  const [w0, h0] = k.native!;
  const who = whoOf(k);
  const p = Math.min(1, upperTail(t.z) * t.tried * keys * tilts);
  const turnTitle = tilt ? `${degrees(tilt.theta).toFixed(1)}° の回転を戻し、` : '';
  const turnBack = tilt
    ? `そこで、画像を${tilt.theta > 0 ? '反時計回り' : '時計回り'}に ${degrees(tilt.theta).toFixed(1)}° 回して元の向きに戻してから、次の照合を行いました。`
    : '';
  const turnDetail = !tilt
    ? ''
    : tilt.by === 'lattice'
      ? `この画像では、16 画素周期の格子成分 (生成時の内部の升目の跡) が、全体に ${degrees(tilt.theta).toFixed(1)}° 傾いていました。${turnBack}`
      : `この画像を少しずつ回しながら、鍵を粗くしたもの (4 画素ごとの平均) との相関を調べると、${degrees(tilt.theta).toFixed(1)}° 回したところで相関がはっきり強くなりました (回転された画像とみられます)。${turnBack}`;
  const turnRaw = tilt
    ? `回転 ${((tilt.theta * 180) / Math.PI).toFixed(2)}° (${tilt.by === 'lattice' ? `格子の強さ ${tilt.t.toFixed(0)}` : `粗い格子の相関 ${tilt.t.toFixed(1)}`}, 試した角度 ${tilts}), `
    : '';
  if (k.lockNativeOnly) {
    const cut = t.frame[0] < 0.98 || t.frame[1] < 0.98;

    const scaled = Math.abs(t.scale - 1) > 0.002;
    const resized = `${t.scale.toFixed(2)} 倍に${t.scale > 1 ? '拡大' : '縮小'}`;
    return {
      id: k.family ? `canvasprint-${k.family}-size` : `canvasprint-${k.id}`,
      category: 'watermark',
      title: `${who}に共通する固定パターンと一致 (${turnTitle}切り抜きの位置${scaled ? 'と倍率' : ''}を探して照合 / ${t.z.toFixed(1)}σ)`,
      detail:
        `${who}には、画像の枠に対して決まった位置に乗る微小な固定パターンがあります。` +
        turnDetail +
        `${tilt ? '戻した画像も' : 'この画像は'}枠がそのままでは一致しないので、` +
        `元の画像の大きさを ${w0}×${h0} (${k.provider.replace(/\s*\(.*$/, '')} がよく出力する大きさの 1 つ) と仮定し、` +
        (scaled
          ? `画像に残っている 16 画素周期の格子成分 (生成時の内部の升目の跡) から倍率を読み取ったうえで、切り抜きの位置を 1 画素単位ですべて調べました。`
          : '切り抜きの位置を 1 画素単位ですべて調べました。') +
        (cut
          ? `この画像は、元の画像の横 ${pct(t.frame[0])}・縦 ${pct(t.frame[1])} の範囲 (左端から ${pct(Math.max(0, t.x) / w0)}・上端から ${pct(Math.max(0, t.y) / h0)} の位置) を、${scaled ? `切り抜いて ${resized}した` : '拡大縮小なしで切り抜いた'}ものとみられます。`
          : scaled
            ? `この画像は、元の画像のほぼ全体を ${resized}したものとみられます (縦横比が元の画像と少し違うか、端が数画素切り落とされています)。`
            : '画像の枠は元の画像とほぼ同じで、位置が数画素ずれているとみられます。') +
        `その位置での相関は、ほかの位置での相関 (この画像自身で測った「パターンが無いときの値」の見本) の標準偏差の ${t.z.toFixed(1)} 倍です。` +
        `パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(p)} です (調べた位置・大きさの候補・鍵の数${tilt ? '・角度の候補の数' : ''}を含む)。` +
        (scaled || tilt
          ? ''
          : '拡大・縮小された切り抜き (スクリーンショットなど) は、画像に残る格子成分から倍率を読み取れた場合に限って照合できます。') +
        (k.family
          ? 'このパターンには、出力サイズによらない成分 (透かしの固定成分とみられるもの) と、出力サイズごとに決まった固定ノイズ (描画処理に由来するとみられるもの) が混ざっていて、切り抜かれた画像では両者を区別できません。'
          : '') +
        'SynthID の検出器や鍵は公開されていないので、これが SynthID そのものだという確認はできません。',
      strength:
        t.level === 'definitive' ? 'definitive' : t.level === 'strong' ? 'strong' : 'moderate',
      direction: 'ai',
      provider: k.provider,
      raw: `${turnRaw}鍵 ${k.id} (${k.count} 枚), z = ${t.z.toFixed(2)}, 仮定した大きさ ${w0}×${h0}, ${scaled ? `倍率 ${t.scale.toFixed(4)}, ` : ''}位置 (${t.x}, ${t.y}), 枠に占める割合 (${t.frame[0].toFixed(3)}, ${t.frame[1].toFixed(3)}), 調べた数 ${t.tried}`,
    };
  }
  const scaled = Math.abs(t.scale - 1) > 0.002;
  const scale = scaled
    ? `${t.scale.toFixed(3)} 倍に${t.scale > 1 ? '拡大' : '縮小'}`
    : '拡大縮小なし';
  const padded = t.image[0] < 0.98 || t.image[1] < 0.98;
  const cropped = t.frame[0] < 0.98 || t.frame[1] < 0.98;
  const where = padded
    ? `元の画像 (${w0}×${h0})${cropped ? ` の横 ${pct(t.frame[0])}・縦 ${pct(t.frame[1])} の範囲` : ''} が、この画像の横 ${pct(t.image[0])}・縦 ${pct(t.image[1])} を占めているとみられます (${scale})。まわりは余白や別の画面です。`
    : cropped
      ? `この画像は、元の画像 (${w0}×${h0}) の横 ${pct(t.frame[0])}・縦 ${pct(t.frame[1])} の範囲 (左端から ${pct(Math.max(0, t.x) / w0)}・上端から ${pct(Math.max(0, t.y) / h0)} の位置) を切り抜いたものとみられます (${scale})。`
      : `画像の枠は元の画像 (${w0}×${h0}) とほぼ同じで、位置が数画素ずれているとみられます (${scale})。`;
  return {
    id: `canvasprint-${k.id}`,
    category: 'watermark',
    title: `${who}に共通する固定パターンと一致 (${turnTitle}位置${tilt ? '' : 'と倍率'}を探して照合 / ${t.z.toFixed(1)}σ)`,
    detail:
      `${who}には、出力サイズごとに決まった固定ノイズが、毎回同じ画素の位置に乗っています。` +
      turnDetail +
      `${tilt ? '戻した画像も' : 'この画像は'}枠がそのままでは一致しないので、` +
      (tilt
        ? '鍵との相互相関を、位置 (1 画素単位ですべて) を変えながら調べました。'
        : '鍵との相互相関を、位置 (1 画素単位ですべて) と倍率 (0.45〜1.6 倍) を変えながら調べました。') +
      where +
      `その位置での相関は、ほかの位置での相関 (この画像自身で測った「パターンが無いときの値」の見本) の標準偏差の ${t.z.toFixed(1)} 倍です。` +
      `パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(p)} です (調べた位置・倍率・鍵の数${tilt ? '・角度の候補の数' : ''}を含む)。` +
      'このパターンは絵の内容に関係しない固定ノイズで、描画処理に由来するとみられます (SynthID とは別のものです)。',
    strength:
      t.level === 'definitive' ? 'definitive' : t.level === 'strong' ? 'strong' : 'moderate',
    direction: 'ai',
    provider: k.provider,
    raw:
      turnRaw +
      `鍵 ${k.id} (${k.count} 枚), z = ${t.z.toFixed(2)}, 倍率 ${t.scale.toFixed(4)}, 位置 (${t.x}, ${t.y}) / ${w0}×${h0}, ` +
      `枠に占める割合 (${t.frame[0].toFixed(3)}, ${t.frame[1].toFixed(3)}), 画像に占める割合 (${t.image[0].toFixed(3)}, ${t.image[1].toFixed(3)}), ` +
      `倍率 1 での値 ${t.native === undefined ? '-' : t.native.toFixed(2)}, 粗い探索 ${t.coarse === undefined ? '-' : `${t.coarse.toFixed(2)} (倍率 ${t.coarseScale?.toFixed(3)})`}, 調べた数 ${t.tried}`,
  };
}

const HINT_LATTICE_MIN = 0.3;

const HINT_CANDIDATES = 3;

const HINT_MARGIN = 0.5;

const TURN_MARGIN = 0.5;

const TURN_SCALED_MIN = 120;

const TURN_SAME = (0.1 * Math.PI) / 180;

const CENTER_TRIES = 2;
const CENTER_COARSE_MIN = 4.5;

function latticeScales(px: Pixels): LatticeScale[] {
  const w = Math.min(px.width, 2048);
  const h = Math.min(px.height, 2048);
  const v = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    let i = y * px.width * 4;
    const o = y * w;
    for (let x = 0; x < w; x++, i += 4)
      v[o + x] = 0.299 * px.data[i] + 0.587 * px.data[i + 1] + 0.114 * px.data[i + 2];
  }
  return latticeScalesOf(v, w, h);
}

function latticeScalesOf(v: Float64Array, w: number, h: number): LatticeScale[] {
  const blur = gaussianBlur(v, w, h, 2);
  const res = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) res[i] = Math.max(-2, Math.min(2, v[i] - blur[i]));
  return latticeCandidates(res, w, h, HINT_CANDIDATES)
    .filter((c) => c.corr >= HINT_LATTICE_MIN)
    .map(({ sx, sy }) => ({ sx, sy }));
}

export interface GeometryHints {
  scales?: LatticeScale[];

  tilts?: LatticeTilt[];
}

export function geometryHints(px: Pixels): GeometryHints {
  const out: GeometryHints = {};
  if (Math.min(px.width, px.height) >= LOCK_MIN_SIDE) out.scales = latticeScales(px);
  if (px.width * px.height <= LOCK_NATIVE_MAX_AREA)
    out.tilts = latticeTilt(plainLuma(px), px.width, px.height);
  return out;
}

const NULL_NOTE =
  'パターンの無い画像 (実写・他社の生成 AI など約 5,300 枚) で測った最大値は、正規化座標の照合が 5.1σ、位置と倍率の探索が 7.0 です。';

const virtualCache = new WeakMap<CanvasKey, CanvasKey[]>();
function virtualKeys(k: CanvasKey): CanvasKey[] {
  if (!k.lockSizes?.length || k.native) return [];
  let list = virtualCache.get(k);
  if (!list) {
    list = k.lockSizes.map((native) => ({
      ...k,
      native,
      lockNativeOnly: true,
      crop: undefined,
      lockSizes: undefined,
    }));
    virtualCache.set(k, list);
  }
  return list;
}

export function warmCanvasKeys(keys: readonly CanvasKey[]): boolean {
  const sound = keys.filter(
    (k) => k.data.length === k.size * k.size && canvasKeyQuality(k).grade !== 'poor',
  );
  if (warmLockKey([...sound.filter((k) => k.native), ...sound.flatMap(virtualKeys)])) return true;

  const todo = sound.filter((k) => !k.native && !flatKeyReady(k));
  if (todo.length === 0) return false;
  flatKey(todo[0]);
  return todo.length > 1;
}

interface FamilyEntry {
  k: CanvasKey;
  m: CanvasMatch;
}

interface FamilyResult {
  kind: 'cross' | 'size' | 'hint' | 'none';

  best?: FamilyEntry;

  all: FamilyEntry[];
}

const matched = (m: CanvasMatch) => m.level !== 'none' && m.level !== 'hint';
const REFS_LABEL = { wide: '横長', tall: '縦長' } as const;

function judgeFamily(all: FamilyEntry[], ratio: number): FamilyResult {
  const seen = (m: CanvasMatch) => {
    const r = m.orient >= 4 ? 1 / ratio : ratio;
    return r > 1.02 ? 'wide' : r < 0.98 ? 'tall' : 'square';
  };
  const hits = all.filter((e) => matched(e.m)).sort((a, b) => b.m.z - a.m.z);
  if (hits.length === 0) {
    const hint = all.filter((e) => e.m.level === 'hint').sort((a, b) => b.m.z - a.m.z)[0];
    return { kind: hint ? 'hint' : 'none', best: hint, all };
  }
  const square = hits.every((e) => seen(e.m) === 'square');
  const cross = square ? hits.length >= 2 : hits.some((e) => e.k.refs !== seen(e.m));
  return { kind: cross ? 'cross' : 'size', best: hits[0], all };
}

function hintEvidence(k: CanvasKey, m: CanvasMatch, keys: number): Evidence {
  const who = whoOf(k);
  const p = Math.min(1, upperTail(m.z / NULL_SD) * m.tested * keys);
  return {
    id: `canvasprint-${k.family ?? k.id}-hint`,
    category: 'statistical',
    title: `${who}に共通する固定パターンに弱い一致 (正規化座標 ${m.z.toFixed(1)}σ・判定基準には届かず)`,
    detail:
      `画像全体を一定の解像度に写した座標 (正規化座標) で、${who}に共通する微小な固定パターンと弱く一致しています。` +
      `パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(p)} で、誤って疑いをかけないための判定基準 (${CANVAS_LEVELS.match}σ) には届きません。これだけでは AI 生成とは言えません。`,
    strength: 'weak',
    direction: 'ai',
  };
}

function frameEvidence(k: CanvasKey, m: CanvasMatch, keys: number, fam?: FamilyResult): Evidence {
  const q = canvasKeyQuality(k);
  const p = Math.min(1, upperTail(m.z / NULL_SD) * m.tested * keys);
  const how = [
    m.orient ? `${ORIENT_LABEL[m.orient]}された画像として、向きを戻して照合` : '',
    m.inverted ? '明暗が反転した画像として照合' : '',
  ]
    .filter(Boolean)
    .join('・');
  const tag = [m.orient ? ORIENT_LABEL[m.orient] : '', m.inverted ? '明暗反転' : '']
    .filter(Boolean)
    .join('・');
  const who = whoOf(k);
  const sizeOnly = fam?.kind === 'size';
  const about = fam
    ? `鍵は、参照画像の向きごとに 2 本あります (${fam.all.map((e) => `${REFS_LABEL[e.k.refs ?? 'wide']}の参照 ${e.k.count} 枚から作った鍵で ${e.m.z.toFixed(1)}σ`).join('、')})。` +
      '1 本の鍵には、出力サイズによらない成分のほかに、参照画像の出力サイズごとに決まった固定ノイズも混ざっています。' +
      (sizeOnly
        ? 'この画像は、片方の鍵とだけ一致しました。出力サイズによらない成分は、参照画像の向きに関係なく両方の鍵に入っているので、片方としか一致しないのは、' +
          'その鍵に混ざっている出力サイズごとの固定ノイズ (描画処理に由来するとみられるもの) と一致したためと考えられます。出力サイズによらない成分 (透かしの固定成分とみられるもの) は確かめられていません。'
        : 'この画像は、この画像の出力サイズのノイズを含まない鍵 (向きの違う参照だけから作った鍵) でも一致したので、出力サイズによらない成分があると判断しました。')
    : k.aspect
      ? `鍵は、この縦横比の ${k.provider} の生成画像 ${k.count} 枚から作ったもので、その画像を除いて作り直した鍵での値 (1 枚抜き検証) は中央値 ${q.median.toFixed(1)}σ です。`
      : `鍵は、${k.provider} 製と確認できた実画像 ${k.count} 枚 (サイズと縦横比はさまざま) から作ったもので、その画像を除いて作り直した鍵での値 (1 枚抜き検証) は中央値 ${q.median.toFixed(1)}σ です。`;
  const nature = sizeOnly
    ? ''
    : k.nature !== undefined
      ? k.nature
      : k.aspect
        ? 'このパターンは、同じ出力サイズの画像すべてに同じ位置で乗っている強い固定ノイズで、絵の内容に関係しません (描画処理に由来するとみられ、SynthID とは別のものです)。'
        : fam
          ? 'このパターンは画像のサイズや縦横比によらず同じ位置に乗るので、絵柄ではなく透かしの固定成分とみられます。'
          : 'このパターンは画像のサイズや縦横比によらず同じ位置に乗り、単色の画像にも乗るので、絵柄ではなく透かしの固定成分とみられます。';
  return {
    id: fam ? `canvasprint-${k.family}${sizeOnly ? '-size' : ''}` : `canvasprint-${k.id}`,
    category: 'watermark',
    title: sizeOnly
      ? `${who}の、出力サイズごとの固定ノイズと一致 (正規化座標 ${m.z.toFixed(1)}σ${tag ? `・${tag}` : ''})`
      : `${who}に共通する固定パターンと一致 (正規化座標 ${m.z.toFixed(1)}σ${tag ? `・${tag}` : ''})`,
    detail:
      `画像全体を一定の解像度に写した座標 (正規化座標) で、${who}に共通する微小な固定パターンが見つかりました` +
      (how ? ` (${how})` : '') +
      `。32px のブロックのうち ${Math.round(m.positive * 100)}% で正の相関があります。` +
      about +
      `パターンの無い画像で偶然この値以上になる確率は約 ${oneIn(p)} です (試した向き・鍵の数を含む)。` +
      nature +
      'リサイズ・再圧縮・ぼかしの後も残ります。' +
      (k.crop
        ? ''
        : '画像の枠がずれる加工 (切り抜き・余白の追加・斜めの回転) のあとは、この照合ではなく、位置・倍率・角度を探す照合で調べます。') +
      (k.aspect && k.nature === undefined
        ? ''
        : 'SynthID の検出器や鍵は公開されていないので、これが SynthID そのものだという確認はできません。'),
    strength:
      m.level === 'definitive' ? 'definitive' : m.level === 'strong' ? 'strong' : 'moderate',
    direction: 'ai',
    provider: k.provider,
    raw:
      `鍵 ${k.id} (${k.count} 枚), z = ${m.z.toFixed(2)}, 正のブロック ${(m.positive * 100).toFixed(1)}%, 向き ${m.orient}${m.inverted ? ', 明暗反転' : ''}, 試した仮説 ${m.tested}` +
      (fam
        ? `, 組の判定 ${fam.kind} (${fam.all.map((e) => `${e.k.id} ${e.m.z.toFixed(2)}`).join(', ')})`
        : ''),
  };
}

function collect(
  entries: FamilyEntry[],
  name: (k: CanvasKey) => string | undefined,
): Map<string, FamilyEntry[]> {
  const map = new Map<string, FamilyEntry[]>();
  for (const e of entries) {
    const key = name(e.k);
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(e);
    else map.set(key, [e]);
  }
  return map;
}
const byFamily = (entries: FamilyEntry[]) => collect(entries, (k) => k.family);
const byGroup = (entries: FamilyEntry[]) => collect(entries, (k) => k.group);

const WARP_TRIES = 2;

const DEEP_TILT_MAX = (45 * Math.PI) / 180;
const DEEP_TILT_FROM = (14.5 * Math.PI) / 180;

const DEEP_SPIN_STEP = (24 * Math.PI) / 180;
const DEEP_SPINS = 7;
const DEEP_SPIN_SIDE = 1536;

const DEEP_ORIENTS = [1, 2, 3, 5, 6] as const;

const frameOnlyCache = new WeakMap<CanvasKey, CanvasKey>();
function frameOnly(k: CanvasKey): CanvasKey {
  let v = frameOnlyCache.get(k);
  if (!v) frameOnlyCache.set(k, (v = { ...k, crop: undefined, lockSizes: undefined }));
  return v;
}

function warpLabel(hit: WarpHit): string {
  const pc = `${(Math.abs(hit.amount) * 100).toFixed(1)}%`;
  switch (hit.kind) {
    case 'shear-x':
      return `横方向のせん断 ${pc}`;
    case 'shear-y':
      return `縦方向のせん断 ${pc}`;
    case 'keystone-top':
      return `台形歪み (上辺 ${pc})`;
    case 'keystone-bottom':
      return `台形歪み (下辺 ${pc})`;
    case 'keystone-left':
      return `台形歪み (左辺 ${pc})`;
    case 'rotate':
      return `${((Math.abs(hit.amount) * 180) / Math.PI).toFixed(1)}° の回転 (面積が最大の範囲の切り抜き)`;
    default:
      return `台形歪み (右辺 ${pc})`;
  }
}

export interface KeyMatching {
  needsGeometry: boolean;

  finish(hints?: GeometryHints): Evidence[];
}

export function canvasKeyEvidence(px: Pixels, keys: readonly CanvasKey[]): Evidence[] {
  return canvasKeyMatching(px, keys).finish();
}

export const DEEP_STAGES = {
  tilt: '大きな角度の回転 (格子の傾き)',
  panels: '画像を等分した区画の照合',
  embedded: '小さく置かれた画像の照合',
  warp: 'せん断・台形歪みの総当たり',
  turn: '向きを変えての、中心まわりの回転',
  carrier: '大きな角度の回転 (搬送波の傾き)',
  crops: '向きを変えての、切り抜きの照合',
} as const;

export function canvasKeyMatching(
  px: Pixels,
  keys: readonly CanvasKey[],
  mode: 'full' | 'inner' | 'frame' | 'deep' = 'full',
  progress?: (stage: string) => boolean | void,
): KeyMatching {
  const nothing: KeyMatching = { needsGeometry: false, finish: () => [] };

  const ratio = px.width / px.height;
  const fits = (k: CanvasKey) =>
    !k.aspect ||
    (ratio >= k.aspect[0] && ratio <= k.aspect[1]) ||
    (1 / ratio >= k.aspect[0] && 1 / ratio <= k.aspect[1]);
  const sound = keys.filter(
    (k) => k.data.length === k.size * k.size && canvasKeyQuality(k).grade !== 'poor',
  );
  const usable = sound.filter(fits);

  const locked = [...sound.filter((k) => k.native), ...sound.flatMap(virtualKeys)];
  if (usable.length === 0 && locked.length === 0) return nothing;

  const frameOk = canvasEligible(px.width, px.height);
  const luma = canvasLuma(px, locked.length ? LOCK_MIN_SIDE : undefined);
  if (!luma) return nothing;
  const out: Evidence[] = [];
  const cache = new Map<number, Int8Array>();

  const tested: string[] = [];
  const label = (k: CanvasKey) =>
    `${k.provider.replace(/\s*\(.*$/, '')}${k.tag ? ` ${k.tag}` : ''}${k.native ? ` (${k.native[0]}×${k.native[1]})` : ''}`;
  const grouped: FamilyEntry[] = [];
  const pooled: FamilyEntry[] = [];

  const tryTurns = (plain: Float64Array, turns: Turn[], note: string): void => {
    if (turns.length === 0) return;
    const { width: w, height: h } = px;
    let mean = 0;
    for (let i = 0; i < plain.length; i++) mean += plain[i];
    mean /= plain.length;
    const hintKeys = locked.filter((k) => k.lockNativeOnly);
    let closest = 0;
    for (const turn of turns) {
      const turned = rotatePlane(plain, w, h, turn.theta, mean);
      const back = canvasLumaOf(Float64Array.from(turned), w, h);
      const all = pixelLockSearch(back, w, h, locked, false, undefined, true);
      closest = Math.max(closest, ...all.map((t) => Math.max(t.z, t.native ?? 0)));
      let top = all
        .filter((t) => t.z >= LOCK_LEVELS.match + TURN_MARGIN)
        .sort((a, b) => b.z - a.z)[0];
      let k = top && locked[all.indexOf(top)];
      if (!top && hintKeys.length > 0 && turn.by === 'lattice' && turn.t >= TURN_SCALED_MIN) {
        const cw = Math.min(w, 2048);
        const ch = Math.min(h, 2048);
        const part = new Float64Array(cw * ch);
        for (let y = 0; y < ch; y++) part.set(turned.subarray(y * w, y * w + cw), y * cw);
        const hints = latticeScalesOf(part, cw, ch);
        if (hints.length > 0) {
          const scaled = pixelLockAtScales(back, w, h, hintKeys, hints);
          closest = Math.max(closest, ...scaled.map((t) => t.z));
          top = scaled
            .filter((t) => t.z >= LOCK_LEVELS.match + HINT_MARGIN + TURN_MARGIN)
            .sort((a, b) => b.z - a.z)[0];
          k = top && hintKeys[scaled.indexOf(top)];
        }
      }
      if (top && k) {
        const hint = out.findIndex((e) => e.id === `canvasprint-${k.family ?? k.id}-hint`);
        if (hint >= 0) out.splice(hint, 1);
        out.push(lockEvidence(k, top, locked.length, turn, turns.length));
        break;
      }
    }
    tested.push(
      `${note} (${turns.map((t) => `${((t.theta * 180) / Math.PI).toFixed(1)}°`).join('・')}) 最大 ${closest.toFixed(1)}`,
    );
  };

  const verifyRestored = (
    plane: Float64Array,
    w: number,
    h: number,
    key: CanvasKey,
  ): { flatZ: number; marks: Evidence[] } => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = plane[i];
      data[i * 4 + 3] = 255;
    }
    const restored: Pixels = { width: w, height: h, data };
    const restoredLuma = canvasLuma(restored);
    if (!restoredLuma) return { flatZ: 0, marks: [] };
    const flatZ = canvasCorrelation(
      canvasPartsOf(restoredLuma, w, h, key.size).res,
      flatKey(key),
      key.size,
    ).z;
    if (flatZ < CANVAS_LEVELS.strong) return { flatZ, marks: [] };
    const own = `canvasprint-${key.family ?? key.id}`;
    const marks = canvasKeyMatching(restored, keys, 'frame')
      .finish()
      .filter((e) => e.category === 'watermark' && (e.id === own || e.id.startsWith(`${own}-`)));
    return { flatZ, marks };
  };

  const centerStage = (src: Pixels, orient: number): { tried: string[]; closest: number } => {
    const { width: w, height: h } = src;
    const plain = plainLuma(src);
    const tried: string[] = [];
    let closest = 0;
    const turns = centerTurns(
      plain,
      w,
      h,
      usable.filter((k) => !k.native),
    ).slice(0, CENTER_TRIES);
    if (turns.length === 0) return { tried, closest };
    let mean = 0;
    for (let i = 0; i < plain.length; i++) mean += plain[i];
    mean /= plain.length;
    const turned = orient ? `向きを変えて (${ORIENT_LABEL[orient]}) から調べると、` : '';
    for (const turn of turns) {
      const fixed = refineTurn(plain, w, h, turn);
      const deg = (fixed.theta * 180) / Math.PI;
      tried.push(`${deg.toFixed(1)}°`);
      if (fixed.coarse < CENTER_COARSE_MIN) continue;
      const r = restoreFrame(plain, w, h, fixed.theta, fixed.frame[0], fixed.frame[1], mean);

      const v = verifyRestored(r.plane, r.w, r.h, turn.key);
      closest = Math.max(closest, v.flatZ);
      if (v.marks.length === 0) continue;
      const how =
        fixed.shape === 'straighten'
          ? '回転のあと、空白が入らない範囲を中央から切り抜いた形 (写真アプリの傾き補正の形)'
          : fixed.shape === 'inscribed'
            ? '回転のあと、面積が最大になる範囲を中央から切り抜いた形'
            : fixed.shape === 'keep'
              ? '回転のあとも、枠の大きさは元のままの形'
              : `元の枠が、この画像の ${fixed.scale.toFixed(3)} 倍の大きさにあたる形`;
      for (const e of v.marks) {
        const hint = out.findIndex((o) => o.id === `${e.id.replace(/-size$/, '')}-hint`);
        if (hint >= 0) out.splice(hint, 1);
        out.push({
          ...e,
          title: e.title.replace(
            /\)\s*$/,
            `・${orient ? `${ORIENT_LABEL[orient]}と ` : ''}${Math.abs(deg).toFixed(1)}° の回転を戻し、元の枠を復元して照合)`,
          ),
          detail:
            `${turned}この画像は、中心のまわりに ${Math.abs(deg).toFixed(1)}° 回転されているとみられます (${deg > 0 ? '時計回り' : '反時計回り'}。${how})。` +
            '画像と鍵を、中心まわりの極座標に写して相関を取り、回転角と倍率を読み取りました。' +
            `回転を戻し、元の枠 (${r.w}×${r.h}) の中央に置き直してから照合したところ、次のとおり一致しました。` +
            e.detail,
          raw: `${e.raw ?? ''}${e.raw ? ', ' : ''}${orient ? `向き ${orient}, ` : ''}中心まわりの回転 ${deg.toFixed(2)}°, 倍率 ${fixed.scale.toFixed(4)} (${fixed.shape}), 極座標での相関 ${fixed.z.toFixed(1)}, 粗い照合 ${fixed.coarse.toFixed(1)}σ, 周期成分を除いた鍵での照合 ${v.flatZ.toFixed(1)}σ`,
        });
      }
      break;
    }
    return { tried, closest };
  };

  const deepStages = (): Evidence[] => {
    const { width: w, height: h } = px;
    const found = () => out.some((e) => e.category === 'watermark');

    const begin = (stage: string): boolean => !found() && progress?.(stage) !== false;
    const frameKeys = usable.filter((k) => !k.native);
    const plain = plainLuma(px);
    let mean = 0;
    for (let i = 0; i < plain.length; i++) mean += plain[i];
    mean /= plain.length;

    if (locked.length > 0 && w * h <= LOCK_NATIVE_MAX_AREA && begin(DEEP_STAGES.tilt)) {
      const turns: Turn[] = latticeTilt(plain, w, h, false, DEEP_TILT_MAX, DEEP_TILT_FROM).map(
        (t) => ({ theta: t.theta, t: t.t, by: 'lattice' }),
      );
      tryTurns(plain, turns, '15° を超える回転を戻しての探索');
    }

    const matchCuts = (cuts: readonly Region[], what: string, why: string): number => {
      const plainKeys = sound.filter((k) => !k.native).map(frameOnly);
      const best = new Map<string, { e: Evidence; z: number; region: Region }>();
      let n = 0;
      for (const region of cuts) {
        if (!canvasEligible(region.w, region.h)) continue;
        n++;
        for (const e of canvasKeyMatching(cropRegion(px, region), plainKeys, 'frame').finish()) {
          if (
            e.category !== 'watermark' ||
            (e.strength !== 'strong' && e.strength !== 'definitive')
          )
            continue;
          const z = Number(/z = ([\d.]+)/.exec(e.raw ?? '')?.[1] ?? 0);
          const prev = best.get(e.id);
          if (!prev || z > prev.z) best.set(e.id, { e, z, region });
        }
      }
      for (const { e, z, region } of best.values()) {
        out.push({
          ...e,
          id: `${e.id}-panel`,
          title: `画像の一部 (${what}) が一致: ${e.title}`,
          detail:
            `画像の全体では一致しなかったので、${why} ${n} 個の区画を 1 枚ずつの画像として照合したところ、${describeRegion(px, region)} が、次のとおり一致しました。` +
            e.detail +
            '一致したのはこの区画だけなので、画像の全体が AI 生成とは限りません。',
          direction: 'ai-edit',
          raw: `${e.raw ?? ''}${e.raw ? ', ' : ''}${what} (${region.x}, ${region.y}) ${region.w}×${region.h}, z = ${z.toFixed(2)}, 調べた区画 ${n}`,
        });
      }
      return n;
    };
    if (frameOk && begin(DEEP_STAGES.panels)) {
      const cuts: Region[] = [];
      const add = (nx: number, ny: number) => {
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            const x = Math.round((i * w) / nx);
            const y = Math.round((j * h) / ny);
            cuts.push({
              x,
              y,
              w: Math.round(((i + 1) * w) / nx) - x,
              h: Math.round(((j + 1) * h) / ny) - y,
            });
          }
        }
      };
      add(2, 1);
      add(1, 2);
      add(3, 1);
      add(1, 3);
      add(2, 2);
      const n = matchCuts(
        cuts,
        '全体を等分した区画',
        '全体を等分した (左右・上下の半分、3 等分、4 等分)',
      );
      if (!found() && n > 0) tested.push(`等分した ${n} 区画を個別に照合 一致せず`);
    }

    if (begin(DEEP_STAGES.embedded)) {
      const cuts = findRegions(px, true);
      const n =
        cuts.length > 0 ? matchCuts(cuts, '小さく置かれた画像', '継ぎ目の基準をゆるめて探した') : 0;
      if (!found())
        tested.push(
          n > 0
            ? `小さく置かれた画像の候補 ${n} 区画を個別に照合 一致せず`
            : '小さく置かれた画像の候補なし',
        );
    }

    if (frameOk && frameKeys.length > 0 && begin(DEEP_STAGES.warp)) {
      const cands = warpCandidates(luma, w, h, frameKeys).slice(0, WARP_TRIES);
      let closest = 0;
      for (const c of cands) {
        const fixed = refineWarp(luma, w, h, c);
        const r = restoreWarp(plain, w, h, fixed.quad, mean);
        const v = verifyRestored(r.plane, r.w, r.h, c.key);
        closest = Math.max(closest, v.flatZ);
        if (v.marks.length === 0) continue;
        const what = warpLabel(fixed);
        for (const e of v.marks) {
          const hint = out.findIndex((o) => o.id === `${e.id.replace(/-size$/, '')}-hint`);
          if (hint >= 0) out.splice(hint, 1);
          out.push({
            ...e,
            title: e.title.replace(/\)\s*$/, `・${what}を戻し、元の枠を復元して照合)`),
            detail:
              `この画像は、枠ごと${c.kind === 'rotate' ? '回されている' : '歪められている'}とみられます (${what})。変形の種類と量を細かく変えながら、粗い解像度での鍵との相関を総当たりで測り、最もよく合う形を選びました。` +
              `歪みを戻して元の枠 (${r.w}×${r.h}) に置き直してから照合したところ、次のとおり一致しました。` +
              e.detail,
            raw: `${e.raw ?? ''}${e.raw ? ', ' : ''}変形 ${fixed.kind} (${fixed.shape}) ${fixed.kind === 'rotate' ? `${((fixed.amount * 180) / Math.PI).toFixed(2)}°` : `${(fixed.amount * 100).toFixed(2)}%`}, 四隅 ${fixed.quad.map(([x, y]) => `(${x.toFixed(4)}, ${y.toFixed(4)})`).join(' ')}, 粗い照合 ${c.z.toFixed(1)}σ → ${fixed.z.toFixed(1)}σ, 周期成分を除いた鍵での照合 ${v.flatZ.toFixed(1)}σ`,
          });
        }
        break;
      }
      if (!found())
        tested.push(
          cands.length
            ? `せん断・台形歪みを戻しての照合 (${cands.map(warpLabel).join('・')}) 最大 ${closest.toFixed(1)}σ`
            : 'せん断・台形歪みの総当たり 候補なし',
        );
    }

    if (frameOk && frameKeys.length > 0 && begin(DEEP_STAGES.turn)) {
      const tried: string[] = [];
      let closest = 0;
      for (let o = 1; o < 8 && !found(); o++) {
        const c = centerStage(orientPixels(px, o), o);
        tried.push(...c.tried);
        closest = Math.max(closest, c.closest);
      }
      if (!found() && tried.length > 0)
        tested.push(
          `向きを変えて、中心まわりの回転を戻しての照合 (${tried.length} 通り) 最大 ${closest.toFixed(1)}σ`,
        );
    }

    const carrierKeys = frameOk ? usable.filter((k) => k.crop) : [];
    if (carrierKeys.length > 0 && begin(DEEP_STAGES.carrier)) {
      const f = Math.min(1, DEEP_SPIN_SIDE / Math.max(w, h));
      const sw = Math.round(w * f);
      const sh = Math.round(h * f);
      const small = f < 1 ? resizePlane(luma, w, h, sw, sh) : luma;
      const tried: string[] = [];
      let closest = 0;
      spin: for (let j = 1; j <= DEEP_SPINS; j++) {
        for (const sign of [1, -1]) {
          const phi = sign * j * DEEP_SPIN_STEP;
          const rot = rotateExpanded(small, sw, sh, phi, mean);
          const parts = new Map<number, Int8Array>();
          for (const k of carrierKeys) {
            let res = parts.get(k.size);
            if (!res) parts.set(k.size, (res = canvasPartsOf(rot.plane, rot.w, rot.h, k.size).res));
            const tilt = carrierTilt(res, k, rot.w / rot.h);
            if (!tilt) continue;
            const total = phi + tilt.theta;
            tried.push(`${((total * 180) / Math.PI).toFixed(1)}°`);

            const wide = rotateExpanded(luma, w, h, total, mean);
            for (const back of [wide, { plane: rotatePlane(luma, w, h, total, mean), w, h }]) {
              const t = canvasCropTrace(
                back.plane,
                back.w,
                back.h,
                canvasPartsOf(back.plane, back.w, back.h, k.size).res,
                k,
              );
              if (t?.broadband) closest = Math.max(closest, t.broadband.z);
              if (
                t &&
                t.level !== 'none' &&
                (!t.joint || t.broadband!.z >= CROP_LEVELS.definitive)
              ) {
                out.push(cropEvidence(k, t, usable.length, { ...tilt, theta: total }));
                break spin;
              }
            }
          }
        }
      }
      if (!found())
        tested.push(
          tried.length
            ? `15° を超える回転を戻して照合 (${tried.join('・')}) 最大 ${closest.toFixed(1)}σ`
            : '15° を超える回転 (搬送波の傾き) 候補なし',
        );
    }

    if ((carrierKeys.length > 0 || locked.length > 0) && begin(DEEP_STAGES.crops)) {
      let closest = 0;
      turnedCrop: for (const o of DEEP_ORIENTS) {
        const turned = orientPixels(px, o);
        const tl = canvasLuma(turned, locked.length ? LOCK_MIN_SIDE : undefined);
        if (!tl) break;
        const note = (e: Evidence): Evidence => ({
          ...e,
          title: e.title.replace(/\)\s*$/, `・${ORIENT_LABEL[o]}を戻して照合)`),
          detail:
            `この画像は、枠がそのままでは一致しなかったので、向きを変えて (${ORIENT_LABEL[o]}) から、切り抜かれた画像としての照合をやり直しました。` +
            e.detail,
          raw: `${e.raw ?? ''}${e.raw ? ', ' : ''}向き ${o}`,
        });
        const parts = new Map<number, Int8Array>();
        for (const k of carrierKeys) {
          let res = parts.get(k.size);
          if (!res)
            parts.set(k.size, (res = canvasPartsOf(tl, turned.width, turned.height, k.size).res));
          const t = canvasCropTrace(tl, turned.width, turned.height, res, k);
          if (t?.broadband) closest = Math.max(closest, t.broadband.z);

          if (t && t.level !== 'none' && !t.joint) {
            out.push(note(cropEvidence(k, t, usable.length * DEEP_ORIENTS.length)));
            break turnedCrop;
          }
        }
        if (locked.length > 0) {
          const all = pixelLockSearch(tl, turned.width, turned.height, locked);
          closest = Math.max(
            closest,
            ...all.map((t) => Math.max(t.z, t.native ?? 0, t.coarse ?? 0)),
          );
          const top = all
            .filter((t) => t.z >= LOCK_LEVELS.match + TURN_MARGIN)
            .sort((a, b) => b.z - a.z)[0];
          if (top) {
            out.push(
              note(
                lockEvidence(locked[all.indexOf(top)], top, locked.length * DEEP_ORIENTS.length),
              ),
            );
            break;
          }
        }
      }
      if (!found())
        tested.push(
          `向きを変えて (${DEEP_ORIENTS.length} 通り)、切り抜きとして照合 最大 ${closest.toFixed(1)}`,
        );
    }
    if (!found()) {
      return [
        {
          id: 'canvasprint-deep-none',
          category: 'statistical',
          title: `徹底検査でも、画素の指紋は一致しませんでした (${tested.join('・')})`,
          detail:
            'ふつうの照合で一致しなかったので、時間のかかる探索 (等分した区画・せん断や台形歪みの総当たり・大きな角度の回転・向きを変えての照合) も行いましたが、どれも判定の基準に届きませんでした。' +
            '指紋が無いことは、実写であることの証明にはなりません (固定パターンを持たない生成画像もあります。強い縮小や圧縮、別の AI での作り直し、撮影時のノイズ除去でも消えます)。',
          strength: 'info',
          direction: 'neutral',
        },
      ];
    }
    return out;
  };
  if (mode === 'deep') return { needsGeometry: false, finish: () => deepStages() };

  const single = (k: CanvasKey, m: CanvasMatch, res: Int8Array): Evidence[] => {
    if ((m.level === 'none' || m.level === 'hint') && k.crop) {
      const t = canvasCropTrace(luma, px.width, px.height, res, k);
      if (t && t.level !== 'none') return [cropEvidence(k, t, usable.length)];

      const tilt = carrierTilt(res, k, px.width / px.height);
      if (tilt) {
        let mean = 0;
        for (let i = 0; i < luma.length; i++) mean += luma[i];
        const back = rotatePlane(luma, px.width, px.height, tilt.theta, mean / luma.length);
        const turned = canvasCropTrace(
          back,
          px.width,
          px.height,
          canvasPartsOf(back, px.width, px.height, k.size).res,
          k,
        );
        tested.push(
          `${label(k)} ${((tilt.theta * 180) / Math.PI).toFixed(1)}° の回転を戻して照合 ${turned?.broadband ? `${turned.broadband.z.toFixed(1)}σ` : '搬送波が基準に届かず'}`,
        );
        if (
          turned &&
          turned.level !== 'none' &&
          (!turned.joint || turned.broadband!.z >= CROP_LEVELS.definitive)
        )
          return [cropEvidence(k, turned, usable.length, tilt)];
      }
    }
    if (m.level === 'none') return [];
    return [
      m.level === 'hint' ? hintEvidence(k, m, usable.length) : frameEvidence(k, m, usable.length),
    ];
  };
  for (const k of frameOk ? usable : []) {
    let res = cache.get(k.size);
    if (!res) {
      res = canvasPartsOf(luma, px.width, px.height, k.size).res;
      cache.set(k.size, res);
    }
    const m = canvasMatch(res, k);
    tested.push(`${label(k)} ${m.z.toFixed(1)}σ`);

    if (k.family) {
      grouped.push({ k, m });
      continue;
    }

    if (k.group) {
      pooled.push({ k, m });
      continue;
    }
    out.push(...single(k, m, res));
  }
  for (const entries of byFamily(grouped).values()) {
    const fam = judgeFamily(entries, ratio);
    if (fam.kind === 'hint') out.push(hintEvidence(fam.best!.k, fam.best!.m, usable.length));
    else if (fam.kind !== 'none')
      out.push(frameEvidence(fam.best!.k, fam.best!.m, usable.length, fam));
  }
  for (const entries of byGroup(pooled).values()) {
    const hit = entries.filter((e) => matched(e.m)).sort((a, b) => b.m.z - a.m.z)[0];
    if (hit) {
      out.push(frameEvidence(hit.k, hit.m, usable.length));
      continue;
    }

    const mark = entries
      .flatMap((e) => single(e.k, e.m, cache.get(e.k.size)!))
      .find((e) => e.category === 'watermark');
    if (mark) out.push(mark);
    else {
      const hint = entries.filter((e) => e.m.level === 'hint').sort((a, b) => b.m.z - a.m.z)[0];
      if (hint) out.push(hintEvidence(hint.k, hint.m, usable.length));
    }
  }
  if (mode === 'frame') return { needsGeometry: false, finish: () => out };

  if (locked.length > 0 && !out.some((e) => e.category === 'watermark')) {
    const all = pixelLockSearch(luma, px.width, px.height, locked);
    const closest = Math.max(0, ...all.map((t) => Math.max(t.z, t.native ?? 0, t.coarse ?? 0)));
    if (all.length) tested.push(`位置と倍率の探索 最大 ${closest.toFixed(1)}`);

    const top = all.filter((t) => t.level !== 'none').sort((a, b) => b.z - a.z)[0];
    if (top) {
      const k = locked[all.indexOf(top)];

      const hint = out.findIndex((e) => e.id === `canvasprint-${k.family ?? k.id}-hint`);
      if (hint >= 0) out.splice(hint, 1);
      out.push(lockEvidence(k, top, locked.length));
    }
  }

  if (!out.some((e) => e.category === 'watermark')) {
    const regions = findRegions(px);
    const frameKeys = sound.filter((k) => !k.native);
    if (regions.length > 0 && frameKeys.length > 0) {
      tested.push(`継ぎ目で区切った ${regions.length} 区画を個別に照合`);
      interface PanelHit {
        k: CanvasKey;
        region: Region;
        level: 'match' | 'strong' | 'definitive';
        z: number;
        how: 'frame' | 'crop';
        sizeOnly: boolean;
      }
      const best = new Map<string, PanelHit>();
      const offer = (id: string, hit: PanelHit) => {
        const prev = best.get(id);
        if (!prev || hit.z > prev.z) best.set(id, hit);
      };
      for (const region of regions) {
        const sub = cropRegion(px, region);
        const subLuma = canvasLuma(sub);
        if (!subLuma) continue;
        const parts = new Map<number, Int8Array>();
        const subGrouped: FamilyEntry[] = [];
        for (const k of frameKeys) {
          let res = parts.get(k.size);
          if (!res) {
            res = canvasPartsOf(subLuma, sub.width, sub.height, k.size).res;
            parts.set(k.size, res);
          }
          const m = canvasMatch(res, k);
          if (k.family) {
            subGrouped.push({ k, m });
            continue;
          }
          if (m.level !== 'none' && m.level !== 'hint')
            offer(k.id, { k, region, level: m.level, z: m.z, how: 'frame', sizeOnly: false });
          else if (k.crop && best.get(k.id)?.level !== 'definitive') {
            const t = canvasCropTrace(subLuma, sub.width, sub.height, res, k);
            if (t && t.level !== 'none')
              offer(k.id, {
                k,
                region,
                level: t.level,
                z: t.broadband!.z,
                how: 'crop',
                sizeOnly: false,
              });
          }
        }
        for (const [family, entries] of byFamily(subGrouped)) {
          const fam = judgeFamily(entries, sub.width / sub.height);
          if (fam.kind !== 'cross' && fam.kind !== 'size') continue;
          const m = fam.best!.m;
          offer(fam.kind === 'size' ? `${family}-size` : family, {
            k: fam.best!.k,
            region,
            level: m.level as PanelHit['level'],
            z: m.z,
            how: 'frame',
            sizeOnly: fam.kind === 'size',
          });
        }
      }

      for (const [id, b] of [...best]) {
        if (
          b.k.group &&
          [...best.values()].some((o) => o !== b && o.k.group === b.k.group && o.z > b.z)
        )
          best.delete(id);
      }
      for (const [id, b] of best) {
        const k = b.k;

        const hint = out.findIndex((e) => e.id === `canvasprint-${k.family ?? k.id}-hint`);
        if (hint >= 0) out.splice(hint, 1);
        const what = b.sizeOnly
          ? `${k.provider} の生成画像の、出力サイズごとの固定ノイズ`
          : `${k.provider} の生成画像に共通する固定パターン`;
        out.push({
          id: `canvasprint-${id}-panel`,
          category: 'watermark',
          title: `画像の一部 (並べられた区画) が、${what}と一致 (${b.z.toFixed(1)}σ)`,
          detail:
            'この画像には、端から端まで続くまっすぐな継ぎ目があり、複数の画像を並べたもの (または余白や枠を足したもの) とみられます。' +
            `継ぎ目で区切った ${regions.length} 個の区画を 1 つずつ照合したところ、${describeRegion(px, b.region)} が、${what}と一致しました ` +
            `(${b.how === 'crop' ? '区画の中で、切り抜き・余白を補正して照合' : '区画を 1 枚の画像として照合'}。${b.z.toFixed(1)}σ)。` +
            (b.sizeOnly
              ? '向きの違う参照だけから作った鍵では一致しなかったので、出力サイズによらない成分 (透かしの固定成分とみられるもの) は確かめられていません。'
              : '') +
            '一致したのはこの区画だけなので、画像の全体が AI 生成とは限りません (元の写真と生成結果を並べた比較画像などでも、こうなります)。',
          strength:
            b.level === 'definitive' ? 'definitive' : b.level === 'strong' ? 'strong' : 'moderate',
          direction: 'ai-edit',
          provider: k.provider,
          raw: `鍵 ${k.id} (${k.count} 枚), 区画 (${b.region.x}, ${b.region.y}) ${b.region.w}×${b.region.h}, z = ${b.z.toFixed(2)}, 照合の方法 ${b.how}, 調べた区画 ${regions.length}`,
        });
      }
    }
  }

  const open = !out.some((e) => e.category === 'watermark');
  const wantsScales =
    open && locked.some((k) => k.lockNativeOnly) && Math.min(px.width, px.height) >= LOCK_MIN_SIDE;
  const wantsTilts = open && locked.length > 0 && px.width * px.height <= LOCK_NATIVE_MAX_AREA;
  let finished: Evidence[] | undefined;
  const finish = (given?: GeometryHints): Evidence[] => (finished ??= rest(given));
  const rest = (given?: GeometryHints): Evidence[] => {
    if (!out.some((e) => e.category === 'watermark')) {
      const hintKeys = locked.filter((k) => k.lockNativeOnly);
      const hints =
        hintKeys.length > 0 && Math.min(px.width, px.height) >= LOCK_MIN_SIDE
          ? (given?.scales ?? latticeScales(px))
          : [];
      if (hints.length > 0) {
        const scaled = pixelLockAtScales(luma, px.width, px.height, hintKeys, hints);
        tested.push(
          `格子から読んだ倍率での探索 最大 ${Math.max(0, ...scaled.map((t) => t.z)).toFixed(1)}`,
        );
        const top = scaled
          .filter((t) => t.z >= LOCK_LEVELS.match + HINT_MARGIN)
          .sort((a, b) => b.z - a.z)[0];
        if (top) {
          const k = hintKeys[scaled.indexOf(top)];
          const hint = out.findIndex((e) => e.id === `canvasprint-${k.family ?? k.id}-hint`);
          if (hint >= 0) out.splice(hint, 1);
          out.push(lockEvidence(k, top, hintKeys.length));
        }
      }
    }

    if (
      locked.length > 0 &&
      px.width * px.height <= LOCK_NATIVE_MAX_AREA &&
      !out.some((e) => e.category === 'watermark')
    ) {
      const { width: w, height: h } = px;
      const plain = plainLuma(px);
      const turns: Turn[] = pixelLockAngles(luma, w, h, locked).map((a) => ({
        theta: a.theta,
        t: a.z,
        by: 'key',
      }));
      for (const t of given?.tilts ?? latticeTilt(plain, w, h)) {
        if (turns.every((o) => Math.abs(o.theta - t.theta) > TURN_SAME))
          turns.push({ theta: t.theta, t: t.t, by: 'lattice' });
      }
      tryTurns(plain, turns, '回転を戻しての探索');
    }

    if (mode === 'full' && frameOk && !out.some((e) => e.category === 'watermark')) {
      const c = centerStage(px, 0);
      if (c.tried.length > 0 && !out.some((e) => e.category === 'watermark'))
        tested.push(
          `中心まわりの回転を戻しての照合 (${c.tried.join('・')}) 最大 ${c.closest.toFixed(1)}σ`,
        );
    }
    let framed = '';
    if (mode === 'full' && !out.some((e) => e.category === 'watermark')) {
      const quad = findQuad(px);
      if (quad) {
        const flat = rectifyQuad(px, quad);
        const marks = canvasKeyMatching(flat, keys, 'inner')
          .finish()
          .filter((e) => e.category === 'watermark');
        const where = `四隅 ${quad.corners.map(([x, y]) => `(${Math.round(x)}, ${Math.round(y)})`).join('・')}。画像の ${pct(quad.area)}`;
        for (const e of marks) {
          const hint = out.findIndex((o) => o.id === `${e.id.replace(/-(size|panel)$/, '')}-hint`);
          if (hint >= 0) out.splice(hint, 1);
          out.push({
            ...e,
            id: e.id.endsWith('-panel') ? e.id : `${e.id}-panel`,
            title: `写っている紙・画面の枠の中が一致: ${e.title}`,
            detail:
              `この画像には、四辺がまっすぐな枠が写っています (${where})。紙に印刷された画像や、画面に表示された画像を撮影したものとみられます。` +
              `枠の中を正面から見た長方形 (${flat.width}×${flat.height}) に直してから照合したところ、次のとおり一致しました。` +
              e.detail +
              '一致したのは枠の中だけです。この画像そのものは、生成画像を印刷・表示して撮影したものと考えられます。',
            direction: 'ai-edit',
            raw: `${e.raw ?? ''}${e.raw ? ', ' : ''}撮影された枠の${where}, 辺の縁の割合 (最も弱い辺) ${quad.support.toFixed(2)}`,
          });
        }
        if (marks.length === 0) {
          tested.push('写っている枠 (紙・画面) の中を正面に直して照合 一致せず');
          framed =
            `この画像には、四辺がまっすぐな枠が写っています (${where})。紙に印刷された画像や、画面に表示された画像を撮影したものとみて、枠の中を正面から見た長方形に直して照合しましたが、一致しませんでした。` +
            '印刷や撮影を経ると (特に、スマートフォンのカメラのノイズ除去がかかると)、画素単位の細かい固定パターンは消えることがあります。' +
            'SynthID そのものは、印刷や撮影のあとも公式の検出器で検出されることがあるので、撮影された生成画像かどうかは、公式の検出器で確かめてください。';
        }
      }
    }
    if (out.length === 0 && tested.length > 0) {
      out.push({
        id: 'canvasprint-none',
        category: 'statistical',
        title: `画素の指紋は一致しませんでした (${tested.join('・')})`,
        detail:
          '同梱の鍵 (Google・OpenAI などの生成画像に共通する固定パターン) と照合した値です。判定の基準は、正規化座標の照合が 6σ 以上、位置と倍率の探索が 8 以上で、どれも届きませんでした。' +
          NULL_NOTE +
          framed +
          '指紋が無いことは、実写であることの証明にはなりません (古い世代の Gemini の出力のように、固定パターンを持たない生成画像もあります。強い加工でも消えます)。',
        strength: 'info',
        direction: 'neutral',
      });
    }
    return out;
  };
  return { needsGeometry: wantsScales || wantsTilts, finish };
}
