import type { Container } from './containers';
import type { Evidence, Pixels } from './types';

export interface Processing {
  evidence: Evidence[];

  notes: string[];
}

export function flatFraction(px: Pixels): number {
  const { width: w, height: h, data } = px;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 400_000)));
  let flat = 0;
  let n = 0;
  const lum = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  };
  for (let y = 1; y < h - 1; y += step) {
    for (let x = 1; x < w - 1; x += step) {
      const c = lum(x, y);
      n++;
      if (c <= 8 || c >= 247) continue;
      let same = true;
      for (let dy = -1; dy <= 1 && same; dy++)
        for (let dx = -1; dx <= 1; dx++) if (lum(x + dx, y + dy) !== c) same = false;
      if (same) flat++;
    }
  }
  return n ? flat / n : 0;
}

export function detectProcessing(c: Container, px: Pixels | undefined): Processing {
  const evidence: Evidence[] = [];
  const notes: string[] = [];
  const add = (id: string, title: string, detail: string, note: string) => {
    evidence.push({
      id,
      category: 'statistical',
      title,
      detail,
      strength: 'info',
      direction: 'neutral',
    });
    notes.push(note);
  };

  if (c.format === 'jpeg' && c.jpegQuality !== undefined && c.jpegQuality < 85) {
    add(
      'proc-jpeg',
      `強めの JPEG 圧縮 (推定品質 ${c.jpegQuality})`,
      `量子化テーブルから推定した JPEG 品質は約 ${c.jpegQuality} です。画素単位の微小なパターンは JPEG の量子化で弱まります (OpenAI の固定パターンは品質 75 までは検出でき、60 では取りこぼしが出ます。リサイズと組み合わさるとほぼ消えます)。`,
      `強めの JPEG 圧縮 (推定品質 ${c.jpegQuality})`,
    );
  }
  if (px) {
    const flat = flatFraction(px);
    if (flat >= 0.25) {
      add(
        'proc-flat',
        `色面が平坦な画像 (平坦な画素 ${(flat * 100).toFixed(0)}%)`,
        'ノイズの無い均一な色面が画像の大きな部分を占めています。ベクター変換 (SVG 化して画像に戻したもの)、減色・ポスタリゼーション、単色塗りのイラストや図版に見られる特徴です。こうした画像では画素単位の透かし・指紋は残りません (写真を SVG 変換した実験では、標準設定で検出できたのは 4 枚中 0〜1 枚でした)。',
        'ベクター変換・減色などで色面が平坦化',
      );
    }
    if (Math.min(px.width, px.height) < 512) {
      add(
        'proc-small',
        `画像が小さい (${px.width}×${px.height})`,
        '固定パターンの照合は画像全体の画素を平均して行うため、小さい画像では信号がノイズに埋もれます。サムネイルや強く縮小された画像は判定できないことが多いです。',
        '画像が小さい',
      );
    }
  }
  return { evidence, notes };
}
