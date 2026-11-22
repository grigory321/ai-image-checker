import { describe, expect, it } from 'vitest';
import { analyzeImage } from '../src/core/analyze';
import { baseName, fileNameEvidence, matchFileName } from '../src/core/filename';
import { png } from './helpers';

describe('保存時のファイル名の形式', () => {
  const cases: [string, string][] = [
    ['Gemini_Generated_Image_abcd1234efgh5678.png', 'gemini'],

    ['Gemini_Generated_Image_abcd1234efgh5678-1024x559.jpg', 'gemini'],
    ['Gemini_Generated_Image_abcd1234efgh5678 (2).png', 'gemini'],
    ['Generated Image September 02, 2025 - 9_41PM.png', 'aistudio'],
    ['image_fx_ (3).jpg', 'imagefx'],
    ['ChatGPT Image 2025年4月2日 15_52_17.png', 'chatgpt'],
    ['ChatGPT Image Apr 2, 2025, 03_52_17 PM.png', 'chatgpt'],
    ['ChatGPT-Image-Apr-2-2025-03_52_17-PM-768x512.png', 'chatgpt'],
    ['ChatGPT%20Image%20Apr%202%2C%202025%2C%2003_52_17%20PM.png', 'chatgpt'],
    ['DALL·E 2024-01-15 10.30.45 - A cat on a sofa.png', 'dalle'],
    ['DALL-E-2024-01-15-10.30.45-A-cat-on-a-sofa.webp', 'dalle'],
    ['20250403_1437_Sunset Harbor_simple_compose_01jqz5y8k3f7v9w2x4a6b8c0d1.png', 'sora'],
    ['Copilot_20250419_210735.png', 'copilot'],
    ['OIG2.aBcDeF12345.jpg', 'bing'],
    ['username_a_cat_on_a_sofa_--ar_16_9_1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d_2.png', 'midjourney'],
    ['Firefly a cat on a sofa 12345.jpg', 'firefly'],
    ['ComfyUI_00012_.png', 'comfyui'],
    ['1girl, solo, night city s-1234567890.png', 'novelai'],
    ['Leonardo_Phoenix_a_cat_on_a_sofa_0.jpg', 'leonardo'],
    ['freepik__a-cat-on-a-sofa__12345.png', 'freepik'],
    ['dreamina-2025-03-01-1234-a cat on a sofa.jpeg', 'dreamina'],
    ['C:\\Users\\me\\Downloads\\Gemini_Generated_Image_abcd1234efgh5678.png', 'gemini'],
  ];
  for (const [name, key] of cases) {
    it(`${name} → ${key}`, () => {
      expect(matchFileName(name)?.key).toBe(key);
    });
  }

  it('カメラやスクリーンショット・一般的な名前には反応しない', () => {
    const plain = [
      'IMG_4571.jpeg',
      'DSC01234.JPG',
      'PXL_20250403_143712345.jpg',
      'Screenshot 2025-04-03 at 14.37.12.png',
      'スクリーンショット 2025-04-03 14.37.12.png',
      'image.png',
      'photo-1529626455594-4ff0802cfb7e.jpg',
      '00012-1234567890.png',
      '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d.png',
      'export_1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d.png',
      'photo_edit_1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d.png',
      'gemini.png',
      'chatgpt-logo.png',
      'my_generated_image.png',
      'designer.png',
      'firefly.jpg',
      'IMG_20250403_143712.jpg',
      'F1a2b3cDeFgHiJk.jpg',
      '貼り付けた画像',
      '',
    ];
    for (const name of plain) expect(matchFileName(name), name).toBeUndefined();
  });

  it('拡張子と、CMS・OS が足す接尾辞を除く', () => {
    expect(baseName('a/b/Gemini_Generated_Image_abcd1234-1024x559 (1).jpg')).toBe(
      'Gemini_Generated_Image_abcd1234',
    );
    expect(baseName('photo-scaled.jpeg')).toBe('photo');
  });

  it('弱い手がかりで、これだけでは「疑いあり」にならない', async () => {
    const [e] = fileNameEvidence('Gemini_Generated_Image_abcd1234efgh5678.png');
    expect(e.id).toBe('filename-gemini');
    expect(e.strength).toBe('weak');
    const r = await analyzeImage(png([]), undefined, {
      fileName: 'Gemini_Generated_Image_abcd1234efgh5678.png',
    });
    expect(r.evidence.map((x) => x.id)).toContain('filename-gemini');
    expect(r.verdict.level).toBe('unknown');
    expect(r.verdict.label).toBe('確かな痕跡は見つかりません (弱い兆候のみ)');
    expect(r.verdict.summary).toContain('ファイル名は自由に変えられる');
    expect(r.verdict.source).toBeUndefined();
    expect(r.synthid.status).toBe('unknown');
  });

  it('名前を渡さなければ何も足さない', async () => {
    const r = await analyzeImage(png([]));
    expect(r.evidence.some((x) => x.id.startsWith('filename-'))).toBe(false);
    expect(r.verdict.label).toBe('AI 生成の痕跡は見つかりません');
  });
});
