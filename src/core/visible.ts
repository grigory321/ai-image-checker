import { cropRegion, describeRegion, findRegions } from './panels';
import type { Evidence, Pixels } from './types';

const RN = 12;
const HALF = 18;
const SIDE = 55;
const K_MIN = 1.5;
const K_MAX = 3.1;
const R_MIN = 6;
const R_MAX = 80;
const R_STEP = 1.05;
const SHAPE_P = 0.66;
const SHAPE_K = 0.94;

function star(u: number, v: number): number {
  const s = (Math.abs(u) / SHAPE_K) ** SHAPE_P + (Math.abs(v) / SHAPE_K) ** SHAPE_P;
  return s <= 0.92 ? 1 : s >= 1.08 ? 0 : (1.08 - s) / 0.16;
}

const TPL_N = 2 * HALF + 1;

const MOMENT = (TPL_N * HALF * (HALF + 1) * (2 * HALF + 1)) / 3;

const TEMPLATE = (() => {
  const alpha = new Float64Array(TPL_N * TPL_N);
  let mean = 0;
  for (let y = 0; y < TPL_N; y++) {
    for (let x = 0; x < TPL_N; x++) {
      alpha[y * TPL_N + x] = star((x - HALF) / RN, (y - HALF) / RN);
      mean += alpha[y * TPL_N + x];
    }
  }
  mean /= alpha.length;
  const zero = alpha.map((v) => v - mean);
  let norm = 0;
  for (const v of zero) norm += v * v;
  return { alpha, zero, norm };
})();

const BANDS = (() => {
  const { alpha } = TEMPLATE;
  const near = (x: number, y: number, test: (a: number) => boolean) => {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (dx * dx + dy * dy > 9) continue;
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= TPL_N || yy >= TPL_N) continue;
        if (test(alpha[yy * TPL_N + xx])) return true;
      }
    }
    return false;
  };
  const inner: number[][] = Array.from({ length: 8 }, () => []);
  const outer: number[][] = Array.from({ length: 8 }, () => []);
  for (let y = 0; y < TPL_N; y++) {
    for (let x = 0; x < TPL_N; x++) {
      const a = alpha[y * TPL_N + x];
      const sector =
        Math.floor(((Math.atan2(y - HALF, x - HALF) + Math.PI) / (2 * Math.PI)) * 8) % 8;
      if (a >= 0.95 && near(x, y, (v) => v <= 0)) inner[sector].push(y * TPL_N + x);
      else if (a <= 0 && near(x, y, (v) => v >= 0.95)) outer[sector].push(y * TPL_N + x);
    }
  }
  return { inner, outer };
})();

export interface SparkleMatch {
  radius: number;

  cx: number;
  cy: number;

  ncc: number;

  opacity: number;

  spread: number;

  channels: number;

  delta: number;

  kx: number;
  ky: number;

  edge: number;

  edgeOk: number;
  edgeSectors: number;

  edgeSpread: number;
}

function cornerPatch(plane: Float32Array, size: number, side: number, n: number): Float64Array {
  const out = new Float64Array(n * n);
  const f = side / n;
  const o = size - side;
  if (f >= 1) {
    for (let y = 0; y < n; y++) {
      const y0 = o + y * f;
      const y1 = y0 + f;
      for (let x = 0; x < n; x++) {
        const x0 = o + x * f;
        const x1 = x0 + f;
        let sum = 0;
        let wsum = 0;
        for (let yy = Math.max(0, Math.floor(y0)); yy < y1 && yy < size; yy++) {
          const wy = Math.min(y1, yy + 1) - Math.max(y0, yy);
          for (let xx = Math.max(0, Math.floor(x0)); xx < x1 && xx < size; xx++) {
            const wx = Math.min(x1, xx + 1) - Math.max(x0, xx);
            sum += wy * wx * plane[yy * size + xx];
            wsum += wy * wx;
          }
        }
        out[y * n + x] = wsum > 0 ? sum / wsum : 0;
      }
    }
  } else {
    for (let y = 0; y < n; y++) {
      const sy = Math.min(size - 1.001, Math.max(0, o + (y + 0.5) * f - 0.5));
      const y0 = Math.floor(sy);
      const fy = sy - y0;
      for (let x = 0; x < n; x++) {
        const sx = Math.min(size - 1.001, Math.max(0, o + (x + 0.5) * f - 0.5));
        const x0 = Math.floor(sx);
        const fx = sx - x0;
        const i = y0 * size + x0;
        out[y * n + x] =
          (1 - fy) * ((1 - fx) * plane[i] + fx * plane[i + 1]) +
          fy * ((1 - fx) * plane[i + size] + fx * plane[i + size + 1]);
      }
    }
  }
  return out;
}

export function matchSparkle(px: Pixels): SparkleMatch | undefined {
  const reach = K_MAX + HALF / RN;
  const rMax = Math.min(R_MAX, Math.min(px.width, px.height) / reach - 0.5);
  if (rMax < R_MIN) return undefined;

  const size = Math.min(px.width, px.height, Math.ceil(rMax * reach) + 2);
  const planes = [0, 1, 2].map(() => new Float32Array(size * size));
  const gray = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = ((px.height - size + y) * px.width + (px.width - size + x)) * 4;
      const n = y * size + x;
      planes[0][n] = px.data[i];
      planes[1][n] = px.data[i + 1];
      planes[2][n] = px.data[i + 2];
      gray[n] = 0.299 * px.data[i] + 0.587 * px.data[i + 1] + 0.114 * px.data[i + 2];
    }
  }
  const { alpha, zero, norm } = TEMPLATE;
  let best: { ncc: number; r: number; ix: number; iy: number } | undefined;
  for (let r = R_MIN; r <= rMax; r *= R_STEP) {
    const side = (SIDE * r) / RN;
    if (side > size) break;
    const patch = cornerPatch(gray, size, side, SIDE);
    for (let iy = HALF; iy + HALF < SIDE; iy++) {
      const ky = (SIDE - iy - 0.5) / RN;
      if (ky < K_MIN || ky > K_MAX) continue;
      for (let ix = HALF; ix + HALF < SIDE; ix++) {
        const kx = (SIDE - ix - 0.5) / RN;
        if (kx < K_MIN || kx > K_MAX) continue;
        let dot = 0;
        let sum = 0;
        let sum2 = 0;
        let sumX = 0;
        let sumY = 0;
        for (let y = -HALF; y <= HALF; y++) {
          const po = (iy + y) * SIDE + ix - HALF;
          const to = (y + HALF) * TPL_N;
          let row = 0;
          for (let x = 0; x < TPL_N; x++) {
            const v = patch[po + x];
            dot += zero[to + x] * v;
            row += v;
            sum2 += v * v;
            sumX += (x - HALF) * v;
          }
          sum += row;
          sumY += y * row;
        }

        const varI = sum2 - (sum * sum) / (TPL_N * TPL_N) - (sumX * sumX + sumY * sumY) / MOMENT;
        if (varI < 1e-6) continue;
        const ncc = dot / Math.sqrt(norm * varI);
        if (!best || ncc > best.ncc) best = { ncc, r, ix, iy };
      }
    }
  }
  if (!best) return undefined;
  const at = best;

  const side = (SIDE * at.r) / RN;
  const fit = planes.map((plane) => {
    const patch = cornerPatch(plane, size, side, SIDE);
    let n = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    let sv = 0;
    let sxv = 0;
    let syv = 0;
    for (let y = -HALF; y <= HALF; y++) {
      for (let x = -HALF; x <= HALF; x++) {
        if (alpha[(y + HALF) * TPL_N + x + HALF] > 0) continue;
        const v = patch[(at.iy + y) * SIDE + at.ix + x];
        n++;
        sx += x;
        sy += y;
        sxx += x * x;
        sxy += x * y;
        syy += y * y;
        sv += v;
        sxv += x * v;
        syv += y * v;
      }
    }

    const det =
      n * (sxx * syy - sxy * sxy) - sx * (sx * syy - sxy * sy) + sy * (sx * sxy - sxx * sy);
    const b0 =
      (sv * (sxx * syy - sxy * sxy) - sx * (sxv * syy - sxy * syv) + sy * (sxv * sxy - sxx * syv)) /
      det;
    const b1 =
      (n * (sxv * syy - sxy * syv) - sv * (sx * syy - sxy * sy) + sy * (sx * syv - sxv * sy)) / det;
    const b2 =
      (n * (sxx * syv - sxv * sxy) - sx * (sx * syv - sxv * sy) + sv * (sx * sxy - sxx * sy)) / det;
    let num = 0;
    let den = 0;
    let room = 0;
    let weight = 0;
    for (let y = -HALF; y <= HALF; y++) {
      for (let x = -HALF; x <= HALF; x++) {
        const a = alpha[(y + HALF) * TPL_N + x + HALF];
        if (a <= 0) continue;
        const bg = Math.min(255, Math.max(0, b0 + b1 * x + b2 * y));
        const m = a * (255 - bg);
        num += m * (patch[(at.iy + y) * SIDE + at.ix + x] - bg);
        den += m * m;
        room += m;
        weight += a;
      }
    }
    return { opacity: den > 0 ? num / den : 0, room: room / weight, den };
  });

  const patches = planes.map((plane) => cornerPatch(plane, size, side, SIDE));
  const ratios: number[] = [];
  const byChannel: number[][] = [[], [], []];
  for (let k = 0; k < 8; k++) {
    if (BANDS.inner[k].length < 4 || BANDS.outer[k].length < 4) continue;
    let sum = 0;
    let count = 0;
    patches.forEach((patch, c) => {
      const mean = (idx: number[]) => {
        let t = 0;
        for (const i of idx)
          t += patch[(at.iy - HALF + Math.floor(i / TPL_N)) * SIDE + at.ix - HALF + (i % TPL_N)];
        return t / idx.length;
      };
      const out = mean(BANDS.outer[k]);
      if (255 - out < 20) return;
      const ratio = (mean(BANDS.inner[k]) - out) / (255 - out);
      byChannel[c].push(ratio);
      sum += ratio;
      count++;
    });
    if (count) ratios.push(sum / count);
  }
  const median = (v: number[]) => {
    const t = [...v].sort((a, b) => a - b);
    return t.length ? (t[(t.length - 1) >> 1] + t[t.length >> 1]) / 2 : 0;
  };
  const edge = median(ratios);
  const edgeOk = ratios.filter((v) => v >= 0.36 && v <= 0.64).length;

  const channelEdges = byChannel.filter((v) => v.length >= 5).map(median);
  const edgeSpread =
    channelEdges.length >= 2 ? Math.max(...channelEdges) - Math.min(...channelEdges) : 0;

  const usable = fit.filter((f) => f.room >= 20);
  const used = usable.length ? usable : fit;
  const total = used.reduce((a, f) => a + f.den, 0);
  const opacity = total > 0 ? used.reduce((a, f) => a + f.opacity * f.den, 0) / total : 0;
  const spread =
    usable.length >= 2
      ? Math.max(...usable.map((f) => f.opacity)) - Math.min(...usable.map((f) => f.opacity))
      : 0;
  const room = 0.299 * fit[0].room + 0.587 * fit[1].room + 0.114 * fit[2].room;
  const scale = at.r / RN;
  return {
    radius: at.r,
    cx: px.width - (SIDE - at.ix - 0.5) * scale,
    cy: px.height - (SIDE - at.iy - 0.5) * scale,
    ncc: at.ncc,
    opacity,
    spread,
    channels: usable.length,
    delta: opacity * room,
    kx: (SIDE - at.ix - 0.5) / RN,
    ky: (SIDE - at.iy - 0.5) / RN,
    edge,
    edgeOk,
    edgeSectors: ratios.length,
    edgeSpread,
  };
}

export function sparkleLevel(s: SparkleMatch): 'strong' | 'moderate' | undefined {
  const square = Math.abs(s.kx - s.ky) <= 0.2;
  const edgeOk =
    s.edgeSectors >= 6 && s.edgeOk >= 0.75 * s.edgeSectors && s.edge >= 0.4 && s.edge <= 0.6;

  const plane = s.opacity >= 0.4 && s.opacity <= 0.6 && s.spread <= 0.12;
  const local =
    edgeOk && s.edgeSpread <= 0.12 && s.ncc >= 0.66 && s.opacity >= 0.3 && s.opacity <= 0.68;
  const overlay = s.delta >= 5 && (plane || local);

  const edgeFair =
    s.edgeSectors < 4 || (s.edgeOk >= s.edgeSectors / 2 && s.edge >= 0.33 && s.edge <= 0.67);
  if (
    overlay &&
    square &&
    edgeFair &&
    (s.ncc >= 0.8 || (edgeOk && s.ncc >= 0.7 && s.channels >= 2))
  )
    return 'strong';
  if (
    overlay &&
    s.channels >= 2 &&
    ((square && edgeFair && s.ncc >= 0.68) || (edgeOk && s.ncc >= 0.55))
  )
    return 'moderate';

  const repeated =
    (s.opacity >= 0.68 && s.opacity <= 0.8) || (s.opacity >= 0.83 && s.opacity <= 0.91);
  if (
    repeated &&
    square &&
    s.ncc >= 0.88 &&
    s.spread <= 0.06 &&
    s.delta >= 5 &&
    (s.edgeSectors < 4 || Math.abs(s.edge - s.opacity) <= 0.1)
  )
    return 'moderate';
  return undefined;
}

const DALLE_BAR: [number, number, number][] = [
  [255, 255, 102],
  [66, 255, 255],
  [81, 218, 76],
  [255, 110, 60],
  [60, 70, 255],
];

export function hasDalleBar(px: Pixels): boolean {
  if (px.width < 160 || px.height < 64) return false;
  return DALLE_BAR.every(([r, g, b], k) => {
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = px.height - 13; y < px.height - 3; y++) {
      for (let x = px.width - 80 + k * 16 + 3; x < px.width - 80 + k * 16 + 13; x++) {
        const i = (y * px.width + x) * 4;
        sum[0] += px.data[i];
        sum[1] += px.data[i + 1];
        sum[2] += px.data[i + 2];
        n++;
      }
    }
    return (
      Math.abs(sum[0] / n - r) < 28 &&
      Math.abs(sum[1] / n - g) < 28 &&
      Math.abs(sum[2] / n - b) < 28
    );
  });
}

export function visibleEvidence(px: Pixels): Evidence[] {
  const ev: Evidence[] = [];
  if (hasDalleBar(px)) {
    ev.push({
      id: 'visible-dalle',
      category: 'visible',
      title: 'DALL·E 2 のカラーバー署名',
      detail: '右下隅に DALL·E 2 が付与していた 5 色 (黄・水色・緑・赤・青) の署名があります。',
      strength: 'strong',
      direction: 'ai',
    });
  }
  const s = matchSparkle(px);
  const level = s ? sparkleLevel(s) : undefined;
  if (s && level) {
    const times = s.opacity > 0.82 ? 3 : s.opacity > 0.66 ? 2 : 1;
    const cropped = Math.abs(s.kx - s.ky) > 0.2;
    ev.push({
      id: 'visible-gemini',
      category: 'visible',
      title: `Gemini の可視透かし (右下のスパークル) を検出 (形の一致 ${s.ncc.toFixed(2)}・濃さ ${s.opacity.toFixed(2)})`,
      detail:
        `右下の隅に、Gemini アプリが生成画像に重ねる半透明の白い 4 点星があります (幅 約 ${Math.round(s.radius * 2.1)}px。中心は右端から ${Math.round(px.width - s.cx)}px・下端から ${Math.round(px.height - s.cy)}px)。` +
        `星形との一致は ${s.ncc.toFixed(2)} (1 で完全に一致)、白を重ねた濃さは ${s.opacity.toFixed(2)} です。` +
        (times === 1
          ? 'Gemini の透かしは白を 0.5 の濃さで重ねたもので、測った値と合います。'
          : `Gemini の透かし (濃さ 0.5) が ${times} 回重なった値 (${times === 2 ? '0.75' : '0.875'}) と合います。Gemini の出力を、Gemini でさらに編集した画像とみられます。`) +
        (s.channels >= 2
          ? `色チャンネルごとの濃さの差は ${s.spread.toFixed(2)} で、白を重ねたものと整合します。`
          : '') +
        (s.edgeSectors >= 4
          ? `星の輪郭をはさんだ明るさの段差も、8 方位のうち ${s.edgeOk} 方位で同じ濃さ (中央値 ${s.edge.toFixed(2)}) を示しています。`
          : '') +
        (cropped
          ? '右端と下端からの距離がそろっていないので、下か右が切り落とされた画像とみられます。'
          : '大きさと位置の関係も、Gemini の出力を縮小・拡大したものと整合します。') +
        (level === 'strong'
          ? ''
          : '形の一致がやや低い・配置がずれているなどの理由で、中程度の根拠として扱います。') +
        'この印は目に見える印なので、切り抜きや塗りつぶしで消せますし、後から描き足すこともできます。画素の指紋や来歴情報より弱い根拠です。',
      strength: level,
      direction: 'ai',
      raw:
        `R = ${s.radius.toFixed(1)}px, 中心 (${s.cx.toFixed(1)}, ${s.cy.toFixed(1)}), 端からの距離 ÷ R = (${s.kx.toFixed(2)}, ${s.ky.toFixed(2)}), 形の一致 ${s.ncc.toFixed(3)}, ` +
        `濃さ ${s.opacity.toFixed(3)}, チャンネル間の差 ${s.spread.toFixed(3)} (${s.channels} チャンネル), 明るさの増分 ${s.delta.toFixed(1)}, 輪郭の段差 ${s.edge.toFixed(3)} (${s.edgeOk}/${s.edgeSectors} 方位)`,
    });
  }
  if (!level) {
    for (const region of findRegions(px)) {
      if (region.x + region.w === px.width && region.y + region.h === px.height) continue;
      const m = matchSparkle(cropRegion(px, region));
      const lv = m ? sparkleLevel(m) : undefined;
      if (!m || !lv) continue;
      ev.push({
        id: 'visible-gemini-panel',
        category: 'visible',
        title: `画像の一部 (並べられた区画) の右下に、Gemini の可視透かし (スパークル) を検出 (形の一致 ${m.ncc.toFixed(2)}・濃さ ${m.opacity.toFixed(2)})`,
        detail:
          `この画像は複数の画像を並べたもの (または余白や枠を足したもの) とみられ、そのうちの 1 区画 (${describeRegion(px, region)}) の右下の隅に、` +
          `Gemini アプリが生成画像に重ねる半透明の白い 4 点星があります (星形との一致 ${m.ncc.toFixed(2)}、白を重ねた濃さ ${m.opacity.toFixed(2)}。Gemini の透かしは 0.5)。` +
          '印があるのはこの区画だけなので、画像の全体が AI 生成とは限りません。目に見える印は、後から描き足すこともできます。',
        strength: lv,
        direction: 'ai-edit',
        raw: `区画 (${region.x}, ${region.y}) ${region.w}×${region.h}, R = ${m.radius.toFixed(1)}px, 形の一致 ${m.ncc.toFixed(3)}, 濃さ ${m.opacity.toFixed(3)}, 輪郭の段差 ${m.edge.toFixed(3)} (${m.edgeOk}/${m.edgeSectors} 方位)`,
      });
      break;
    }
  }
  return ev;
}
