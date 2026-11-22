import { decodeCropKey } from './core/canvascrop';
import { type CanvasKey, decodeCanvasKey } from './core/canvaskey';
import googleCropUrl from './assets/canvas-google-crop.bin?url';
import googleUrl from './assets/canvas-google-key.bin?url';
import imagen4Url from './assets/canvas-imagen4-key.bin?url';
import openaiTallUrl from './assets/canvas-openai-tall-key.bin?url';
import openaiWideUrl from './assets/canvas-openai-wide-key.bin?url';
import openai15SquareUrl from './assets/canvas-openai15-1x1-key.bin?url';
import openai15TallUrl from './assets/canvas-openai15-2x3-key.bin?url';
import openai15WideUrl from './assets/canvas-openai15-3x2-key.bin?url';
import openai2SquareUrl from './assets/canvas-openai2-1254-key.bin?url';
import openai2ApiUrl from './assets/canvas-openai2a-1x1-key.bin?url';
import openai25SquareUrl from './assets/canvas-openai25-1x1-key.bin?url';
import openai25TallUrl from './assets/canvas-openai25-2x3-key.bin?url';
import openai25WideUrl from './assets/canvas-openai25-3x2-key.bin?url';

const GEN25 = '2025 年の GPT-4o / gpt-image-1';
const GEN15 = 'gpt-image-1.5。2025 年 12 月〜2026 年 4 月';
const GEN2 = 'gpt-image-2。2026 年 4 月〜';

const SIZES26: readonly (readonly [number, number])[] = [
  [1536, 1024],
  [1448, 1086],
  [1402, 1122],
  [1491, 1055],
  [1672, 941],
  [1168, 880],
];
const WIDE26: readonly (readonly [number, number])[] = [...SIZES26, [1254, 1254]];
const TALL26: readonly (readonly [number, number])[] = SIZES26.map(([w, h]) => [h, w] as const);
type KeyMeta = Pick<
  CanvasKey,
  | 'aspect'
  | 'native'
  | 'generation'
  | 'lockSizes'
  | 'lockNativeOnly'
  | 'tag'
  | 'family'
  | 'refs'
  | 'group'
  | 'nature'
>;

const IMAGEN4_NATURE =
  'このパターンは絵の内容に関係しない固定成分で、Gemini の画像モデルの固定パターンと一部が共通です (Gemini の画像にこの鍵が弱く一致し、Imagen 4 の画像に Gemini の鍵が弱く一致します)。' +
  '参照画像がすべて 1024×1024 なので、ほかの縦横比の出力にも同じ形で乗るかどうかは確かめられておらず、正方形の画像にだけ使っています。';
const KEYS: { name: string; url: string; crop?: string; meta?: KeyMeta }[] = [
  { name: 'Google', url: googleUrl, crop: googleCropUrl, meta: { group: 'google' } },
  {
    name: 'Google (Imagen 4)',
    url: imagen4Url,
    meta: {
      aspect: [0.98, 1.02],
      generation: 'Imagen 4',
      tag: 'Imagen 4',
      group: 'google',
      nature: IMAGEN4_NATURE,
    },
  },
  {
    name: 'OpenAI (2026 年 5 月〜・横長の参照)',
    url: openaiWideUrl,
    meta: { family: 'openai', refs: 'wide', lockSizes: WIDE26, tag: '2026 横' },
  },
  {
    name: 'OpenAI (2026 年 5 月〜・縦長の参照)',
    url: openaiTallUrl,
    meta: { family: 'openai', refs: 'tall', lockSizes: TALL26, tag: '2026 縦' },
  },
  {
    name: 'OpenAI (gpt-image-2・1254×1254)',
    url: openai2SquareUrl,
    meta: {
      aspect: [0.98, 1.02],
      native: [1254, 1254],
      generation: GEN2,
      tag: '2',
      lockNativeOnly: true,
    },
  },
  {
    name: 'OpenAI (gpt-image-2・API 1024×1024)',
    url: openai2ApiUrl,
    meta: {
      aspect: [0.98, 1.02],
      native: [1024, 1024],
      generation: `${GEN2}。API の出力`,
      tag: '2 API',
      lockNativeOnly: true,
    },
  },
  {
    name: 'OpenAI (gpt-image-1.5・1024×1024)',
    url: openai15SquareUrl,
    meta: { aspect: [0.98, 1.02], native: [1024, 1024], generation: GEN15, tag: '1.5' },
  },
  {
    name: 'OpenAI (gpt-image-1.5・1024×1536)',
    url: openai15TallUrl,
    meta: { aspect: [0.653, 0.68], native: [1024, 1536], generation: GEN15, tag: '1.5' },
  },
  {
    name: 'OpenAI (gpt-image-1.5・1536×1024)',
    url: openai15WideUrl,
    meta: { aspect: [1.47, 1.53], native: [1536, 1024], generation: GEN15, tag: '1.5' },
  },
  {
    name: 'OpenAI (2025 年・1024×1024)',
    url: openai25SquareUrl,
    meta: { aspect: [0.98, 1.02], native: [1024, 1024], generation: GEN25, tag: '2025' },
  },
  {
    name: 'OpenAI (2025 年・1024×1536)',
    url: openai25TallUrl,
    meta: { aspect: [0.653, 0.68], native: [1024, 1536], generation: GEN25, tag: '2025' },
  },
  {
    name: 'OpenAI (2025 年・1536×1024)',
    url: openai25WideUrl,
    meta: { aspect: [1.47, 1.53], native: [1536, 1024], generation: GEN25, tag: '2025' },
  },
];

export interface BuiltinKeys {
  keys: CanvasKey[];

  problems: string[];
}

let cache: Promise<BuiltinKeys> | undefined;

async function load(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function builtinCanvasKeys(): Promise<BuiltinKeys> {
  cache ??= Promise.all(
    KEYS.map(async ({ name, url, crop, meta }): Promise<BuiltinKeys> => {
      try {
        const key: CanvasKey = { ...decodeCanvasKey(await load(url)), builtin: true, ...meta };
        const problems: string[] = [];
        if (crop) {
          try {
            key.crop = decodeCropKey(await load(crop));
          } catch (err) {
            console.warn('切り抜き照合用のデータを読み込めませんでした', crop, err);
            problems.push(`${name} の切り抜き照合用のデータ: ${reason(err)}`);
          }
        }
        return { keys: [key], problems };
      } catch (err) {
        console.warn('鍵を読み込めませんでした', url, err);
        return { keys: [], problems: [`${name}: ${reason(err)}`] };
      }
    }),
  ).then((list) => {
    const all = { keys: list.flatMap((r) => r.keys), problems: list.flatMap((r) => r.problems) };

    if (all.problems.length) cache = undefined;
    return all;
  });
  return cache;
}

export function keyProblemNote(problems: readonly string[]): string | undefined {
  if (!problems.length) return undefined;
  return (
    `同梱の鍵を読み込めなかったため、画素の指紋 (OpenAI・Google などの固定パターン) の照合を一部行っていません (${problems.join('、')})。` +
    'この状態では、OpenAI・Google の生成画像でも「痕跡は見つかりません」と表示されることがあります。' +
    'サイトを設置した方は、assets フォルダの .bin ファイル (13 個) がサーバーに置かれていて、配信が拒否されていないかを確認してください。'
  );
}
