import { inflate, utf8 } from './bytes';
import type { Evidence, Pixels } from './types';

const SIGS: Record<string, { mode: 'alpha' | 'rgb'; gz: boolean }> = {
  stealth_pnginfo: { mode: 'alpha', gz: false },
  stealth_pngcomp: { mode: 'alpha', gz: true },
  stealth_rgbinfo: { mode: 'rgb', gz: false },
  stealth_rgbcomp: { mode: 'rgb', gz: true },
};

function reader(px: Pixels, mode: 'alpha' | 'rgb') {
  const { width, height, data } = px;
  const per = mode === 'alpha' ? 1 : 3;
  const total = width * height * per;
  let pos = 0;
  const bit = (): number => {
    const p = Math.floor(pos / per);
    const ch = mode === 'alpha' ? 3 : pos % 3;
    pos++;
    const x = Math.floor(p / height);
    const y = p % height;
    return data[(y * width + x) * 4 + ch] & 1;
  };
  const bytes = (n: number): Uint8Array | undefined => {
    if (pos + n * 8 > total) return undefined;
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let k = 0; k < 8; k++) v = (v << 1) | bit();
      out[i] = v;
    }
    return out;
  };
  return { bytes };
}

export async function readStealthInfo(
  px: Pixels,
): Promise<{ mode: string; text: string } | undefined> {
  for (const mode of ['alpha', 'rgb'] as const) {
    const r = reader(px, mode);
    const sigBytes = r.bytes(15);
    if (!sigBytes) continue;
    const sig = String.fromCharCode(...sigBytes);
    const spec = SIGS[sig];
    if (!spec || spec.mode !== mode) continue;
    const lenBytes = r.bytes(4);
    if (!lenBytes) continue;
    const bits =
      ((lenBytes[0] << 24) | (lenBytes[1] << 16) | (lenBytes[2] << 8) | lenBytes[3]) >>> 0;
    const payload = r.bytes(Math.floor(bits / 8));
    if (!payload) continue;
    try {
      const text = utf8(spec.gz ? await inflate(payload, 'gzip') : payload);
      return { mode: sig, text };
    } catch {
      return { mode: sig, text: '(展開に失敗)' };
    }
  }
  return undefined;
}

export async function stealthEvidence(px: Pixels): Promise<Evidence[]> {
  const found = await readStealthInfo(px);
  if (!found) return [];
  return [
    {
      id: 'stealth-pnginfo',
      category: 'watermark',
      title: 'ステルス PNG info (LSB ステガノグラフィ)',
      detail: `画素の最下位ビットに生成パラメータが隠されています (${found.mode})。NovelAI や Stable Diffusion WebUI 拡張が使う方式で、メタデータを削除しても残ります。`,
      strength: 'definitive',
      direction: 'ai',
      raw: found.text,
    },
  ];
}
