import type { Evidence } from './types';

interface NameRule {
  key: string;

  service: string;

  pattern: RegExp;

  example: string;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const MONTH =
  '(January|February|March|April|May|June|July|August|September|October|November|December)';

const RULES: NameRule[] = [
  {
    key: 'gemini',
    service: 'Gemini アプリ (Google)',
    pattern: /^Gemini[ _-]Generated[ _-]Image[ _-][A-Za-z0-9]{8,}$/i,
    example: 'Gemini_Generated_Image_abcd1234efgh5678.png',
  },
  {
    key: 'aistudio',
    service: 'Google AI Studio',
    pattern: new RegExp(`^Generated[ _-]Image[ _-]${MONTH}[ _-]\\d{1,2}`, 'i'),
    example: 'Generated Image September 02, 2025 - 9_41PM.png',
  },
  {
    key: 'imagefx',
    service: 'ImageFX (Google)',
    pattern: /^image_fx_?$/i,
    example: 'image_fx_.jpg',
  },
  {
    key: 'chatgpt',
    service: 'ChatGPT (OpenAI)',
    pattern: /^ChatGPT[ _-]Image[ _-]/i,
    example: 'ChatGPT Image 2025年4月2日 15_52_17.png',
  },
  {
    key: 'dalle',
    service: 'DALL·E (OpenAI)',
    pattern: /^DALL[·•.\-_ ]?E[ _-]+\d{4}-\d{2}-\d{2}[ _-]+\d{2}\.\d{2}\.\d{2}/i,
    example: 'DALL·E 2024-01-15 10.30.45 - A cat on a sofa.png',
  },
  {
    key: 'sora',
    service: 'Sora (OpenAI)',
    pattern: /^\d{8}_\d{4}_.+_(simple_compose|remix|blend|storyboard)_01[0-9a-z]{24}$/i,
    example: '20250403_1437_Sunset Harbor_simple_compose_01jqxxxxxxxxxxxxxxxxxxxxxxxx.png',
  },
  {
    key: 'copilot',
    service: 'Microsoft Copilot',
    pattern: /^Copilot_\d{8}_\d{6}$/,
    example: 'Copilot_20250419_210735.png',
  },
  {
    key: 'bing',
    service: 'Bing Image Creator (Microsoft)',
    pattern: /^OIG\d?(\.[A-Za-z0-9_.-]+)?$/,
    example: 'OIG2.aBcDeF12345.jpg',
  },
  {
    key: 'midjourney',
    service: 'Midjourney',
    pattern: new RegExp(`^[A-Za-z0-9.]{2,}(?:_[^_]+){2,}_${UUID}(_\\d)?$`, 'i'),
    example: 'username_a_cat_on_a_sofa_1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d.png',
  },
  {
    key: 'firefly',
    service: 'Adobe Firefly',
    pattern: /^Firefly[ _-].+[ _-]\d{4,6}$/i,
    example: 'Firefly a cat on a sofa 12345.jpg',
  },
  {
    key: 'comfyui',
    service: 'ComfyUI',
    pattern: /^ComfyUI_(temp_[a-z]+_)?\d{5}_?$/,
    example: 'ComfyUI_00001_.png',
  },
  {
    key: 'novelai',
    service: 'NovelAI',
    pattern: /.+ s-\d{6,10}$/,
    example: '1girl, solo s-1234567890.png',
  },
  {
    key: 'leonardo',
    service: 'Leonardo.Ai',
    pattern: /^Leonardo_[A-Za-z0-9]+_.+_\d$/,
    example: 'Leonardo_Phoenix_a_cat_on_a_sofa_0.jpg',
  },
  {
    key: 'freepik',
    service: 'Freepik',
    pattern: /^freepik__.+__\d+$/i,
    example: 'freepik__a-cat-on-a-sofa__12345.png',
  },
  {
    key: 'dreamina',
    service: 'Dreamina / 即夢 (ByteDance)',
    pattern: /^(jimeng|dreamina)-\d{4}-\d{2}-\d{2}-\d+-/i,
    example: 'dreamina-2025-03-01-1234-a cat on a sofa.jpeg',
  },
];

export function baseName(name: string): string {
  let n = name;
  try {
    n = decodeURIComponent(n);
  } catch {}
  n = n.replace(/^.*[\\/]/, '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
  for (let i = 0; i < 4; i++)
    n = n.replace(/(-\d{2,5}x\d{2,5}|[ _]?\(\d+\)|-scaled|-edited|-min| copy|のコピー)$/i, '');
  return n.trim();
}

export function matchFileName(name: string): NameRule | undefined {
  const base = baseName(name);
  if (!base) return undefined;
  return RULES.find((r) => r.pattern.test(base));
}

export function fileNameEvidence(name: string | undefined): Evidence[] {
  const rule = name ? matchFileName(name) : undefined;
  if (!rule || !name) return [];
  return [
    {
      id: `filename-${rule.key}`,
      category: 'metadata',
      title: `ファイル名が ${rule.service} の保存名の形式です`,
      detail:
        `ファイル名「${name}」は、${rule.service} から保存した画像に付く名前の形式 (例: ${rule.example}) と一致します。` +
        'ブログや SNS で縮小・再圧縮されて来歴情報や画素の指紋が消えても、ファイル名だけは残っていることがあります。' +
        'ただし、ファイル名は誰でも自由に変えられ、画像そのものの性質でもありません。弱い手がかりとして表示するだけで、これだけでは AI 生成とは判定しません。',
      strength: 'weak',
      direction: 'ai',
    },
  ];
}
