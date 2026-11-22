import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { analyzeImage } from '../src/core/analyze';
import { parseC2pa } from '../src/core/c2pa';
import { parseContainer } from '../src/core/containers';
import { attribute } from '../src/core/provider';
import type { Evidence } from '../src/core/types';
import { be16, be32, box, cat, cbor, enc, fakeC2pa, jumb, png, pngChunk } from './helpers';

const ids = async (bytes: Uint8Array) => (await analyzeImage(bytes)).evidence.map((e) => e.id);

describe('ファイル内メタデータ', () => {
  it('A1111 の parameters (PNG tEXt)', async () => {
    const text =
      'a cat\nNegative prompt: blurry\nSteps: 20, Sampler: Euler a, CFG scale: 7, Seed: 1';
    const r = await analyzeImage(png([pngChunk('tEXt', cat(enc('parameters'), [0], enc(text)))]));
    expect(r.verdict.source).toContain('Stable Diffusion WebUI');
    expect(r.evidence[0].id).toBe('meta-a1111');
    expect(r.evidence[0].raw).toContain('Steps: 20');
    expect(r.verdict.level).toBe('ai-certain');
    expect(r.width).toBe(64);
  });

  it('ComfyUI ワークフロー (圧縮 zTXt)', async () => {
    const body = cat(enc('prompt'), [0, 0], deflateSync(enc('{"3":{"class_type":"KSampler"}}')));
    expect(await ids(png([pngChunk('zTXt', body)]))).toContain('meta-comfy');
  });

  it('XMP の DigitalSourceType と Google の Credit', async () => {
    const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia" photoshop:Credit="Made with Google AI"/></x:xmpmeta>`;
    const chunk = pngChunk('iTXt', cat(enc('XML:com.adobe.xmp'), [0, 0, 0, 0, 0], enc(xmp)));
    const got = await ids(png([chunk]));
    expect(got).toContain('meta-dst');
    expect(got).toContain('meta-credit');
  });

  it('C2PA: PNG caBX 内の AI 生成マニフェスト', async () => {
    const r = await analyzeImage(png([pngChunk('caBX', fakeC2pa('trainedAlgorithmicMedia'))]));
    const e = r.evidence.find((x) => x.id === 'c2pa-trained');
    expect(e?.strength).toBe('definitive');
    expect(e?.raw).toContain('ChatGPT 1.0');
    expect(e?.raw).toContain('GPT-4o');
    expect(e?.raw).toContain('OpenAI');
  });

  it('SynthID の採用を公表している会社 (NVIDIA・Kakao) の来歴情報: 生成元を示し、公式の検出器へ案内する', async () => {
    const nvidia = await analyzeImage(
      png([
        pngChunk(
          'caBX',
          fakeC2pa('trainedAlgorithmicMedia', 'NVIDIA Cosmos', 'Cosmos-Predict', 'NVIDIA'),
        ),
      ]),
    );
    expect(nvidia.verdict.level).toBe('ai-certain');
    expect(nvidia.verdict.source).toContain('NVIDIA (Cosmos)');

    expect(nvidia.synthid.status).toBe('unknown');
    expect(nvidia.synthid.provider).toBe('NVIDIA (Cosmos)');
    expect(nvidia.synthid.note).toContain('SynthID Detector');
    expect(nvidia.synthid.note).toContain('build.nvidia.com');
    const kakao = await analyzeImage(
      png([
        pngChunk('caBX', fakeC2pa('trainedAlgorithmicMedia', 'Kanana-Kollage', 'Kanana', 'Kakao')),
      ]),
    );
    expect(kakao.verdict.source).toContain('Kakao (Kanana)');
    expect(kakao.synthid.status).toBe('unknown');
    expect(kakao.synthid.provider).toBe('Kakao (Kanana)');

    const google = await analyzeImage(
      png([
        pngChunk(
          'caBX',
          fakeC2pa('trainedAlgorithmicMedia', 'Google Gemini', 'Nano Banana', 'Google LLC'),
        ),
      ]),
    );
    expect(google.synthid.status).toBe('provenance');

    const adobe = await analyzeImage(
      png([
        pngChunk('caBX', fakeC2pa('trainedAlgorithmicMedia', 'Adobe Firefly', 'Firefly', 'Adobe')),
      ]),
    );
    expect(adobe.synthid.status).toBe('unknown');
    expect(adobe.synthid.provider).toBeUndefined();
  });

  it('C2PA: JPEG APP11 に分割された JUMBF を再結合', async () => {
    const store = fakeC2pa(
      'compositeWithTrainedAlgorithmicMedia',
      'Adobe Photoshop',
      'Generative Fill',
      'Adobe',
    );
    const cut = 120;
    const seg = (seq: number, payload: Uint8Array) =>
      cat([0xff, 0xeb], be16(payload.length + 10), enc('JP'), be16(1), be32(seq), payload);

    const jpeg = cat(
      [0xff, 0xd8],
      seg(1, store.subarray(0, cut)),
      seg(2, cat(store.subarray(0, 8), store.subarray(cut))),
      [0xff, 0xd9],
    );
    const r = await analyzeImage(jpeg);
    expect(r.format).toBe('jpeg');
    expect(r.evidence.map((e) => e.id)).toContain('c2pa-composite');
    expect(r.verdict.level).toBe('ai-edit');
  });

  it('C2PA: カメラ撮影は実写の傍証になる', async () => {
    const r = await analyzeImage(
      png([pngChunk('caBX', fakeC2pa('digitalCapture', 'Leica M11-P', 'Leica Camera', 'Leica'))]),
    );
    expect(r.evidence.find((e) => e.id === 'c2pa-capture')?.direction).toBe('real');
    expect(r.verdict.level).toBe('real-likely');
  });

  it('EXIF UserComment (UTF-16BE) の生成パラメータ (WebP)', async () => {
    const text = 'a dog\nSteps: 30, Sampler: DPM++ 2M, Seed: 5';
    const utf16 = cat(...[...text].map((ch) => be16(ch.charCodeAt(0))));
    const uc = cat(enc('UNICODE\0'), utf16);

    const tiff = cat(
      enc('MM'),
      be16(42),
      be32(8),
      be16(1),
      be16(0x8769),
      be16(4),
      be32(1),
      be32(26),
      be32(0),
      be16(1),
      be16(0x9286),
      be16(7),
      be32(uc.length),
      be32(44),
      be32(0),
      uc,
    );
    const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
    const chunk = cat(enc('EXIF'), le32(tiff.length), tiff, tiff.length & 1 ? [0] : []);
    const webp = cat(enc('RIFF'), le32(chunk.length + 4), enc('WEBP'), chunk);
    const r = await analyzeImage(webp);
    expect(r.format).toBe('webp');
    expect(r.evidence.map((e) => e.id)).toContain('meta-a1111');
  });

  it('何もない PNG は「痕跡なし」', async () => {
    const r = await analyzeImage(png([], 100, 100));
    expect(r.evidence).toEqual([]);
    expect(r.verdict.level).toBe('unknown');
    expect(r.verdict.score).toBe(0);
  });

  it('壊れた入力でも例外を投げない', async () => {
    const r = await analyzeImage(
      Uint8Array.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xff, 0xff, 0xff, 1, 2, 3,
      ]),
    );
    expect(r.format).toBe('png');
    expect((await analyzeImage(new Uint8Array(0))).format).toBe('unknown');
  });

  describe('生成元サービスと SynthID', () => {
    it('OpenAI の来歴 → AI 確定。マニフェストに透かしの記録が無ければ、SynthID は画素で確かめる', async () => {
      const r = await analyzeImage(png([pngChunk('caBX', fakeC2pa('trainedAlgorithmicMedia'))]));
      expect(r.verdict.level).toBe('ai-certain');
      expect(r.verdict.source).toMatch(/^OpenAI/);
      expect(r.synthid.provider).toMatch(/^OpenAI/);

      expect(r.synthid.status).toBe('unknown');
      expect(r.synthid.note).toContain('c2pa.watermarked');
      expect(r.evidence.some((e) => e.id === 'synthid-provenance')).toBe(false);

      const c2pa = parseC2pa(
        (await parseContainer(png([pngChunk('caBX', fakeC2pa('trainedAlgorithmicMedia'))]))).jumbf,
      );
      const base = r.evidence.filter((e) => e.category === 'c2pa');
      const pixel = (id: string, category: Evidence['category'] = 'watermark'): Evidence => ({
        id,
        category,
        title: '',
        detail: '',
        strength: category === 'watermark' ? 'definitive' : 'info',
        direction: category === 'watermark' ? 'ai' : 'neutral',
        provider: 'OpenAI (ChatGPT / gpt-image)',
      });
      const none = attribute([...base, pixel('canvasprint-none', 'statistical')], c2pa, []).synthid;
      expect(none.status).toBe('absent');
      const old = attribute([...base, pixel('canvasprint-openai15-2x3')], c2pa, []).synthid;
      expect(old.status).toBe('absent');
      expect(old.note).toContain('gpt-image-1.5');

      const fixed = attribute([...base, pixel('canvasprint-openai')], c2pa, []).synthid;
      expect(fixed.status).toBe('inferred');
      expect(fixed.note).toContain('出力サイズによらない成分');

      const edited = attribute(
        [
          ...base,
          pixel('canvasprint-openai15-1x1'),
          { ...pixel('canvasprint-google'), provider: 'Google (Gemini / Imagen)' },
        ],
        c2pa,
        [],
      ).synthid;
      expect(edited.status).toBe('unknown');
      expect(edited.note).toContain('Google で生成した画像を OpenAI で編集した画像');
    });

    it('Google の来歴 → Google の SynthID', async () => {
      const r = await analyzeImage(
        png([
          pngChunk(
            'caBX',
            fakeC2pa(
              'trainedAlgorithmicMedia',
              'Google Generative AI',
              'Gemini 3 Pro Image',
              'Google LLC',
            ),
          ),
        ]),
      );
      expect(r.evidence[0].title).toContain('Google の SynthID');
      expect(r.verdict.source).toMatch(/^Google/);
    });

    it('IPTC の "Made with Google AI" だけでも Google の SynthID と判断', async () => {
      const xmp = `<x:xmpmeta><rdf:Description photoshop:Credit="Made with Google AI"/></x:xmpmeta>`;
      const r = await analyzeImage(
        png([pngChunk('iTXt', cat(enc('XML:com.adobe.xmp'), [0, 0, 0, 0, 0], enc(xmp)))]),
      );
      expect(r.synthid.provider).toMatch(/^Google/);
      expect(r.verdict.level).toBe('ai-certain');
    });

    it('マニフェストが SynthID を宣言していれば、生成元が何であれ AI 確定', async () => {
      const store = jumb(
        'c2pa',
        jumb(
          'urn:c2pa:1',
          jumb(
            'c2pa.assertions',
            jumb('c2pa.soft-binding', box('cbor', cbor({ alg: 'com.google.synthid' }))),
          ),
        ),
      );
      const r = await analyzeImage(png([pngChunk('caBX', store)]));
      expect(r.evidence[0].id).toBe('synthid-declared');
      expect(r.verdict.level).toBe('ai-certain');
      expect(r.synthid.status).toBe('provenance');
    });

    it('SynthID 以外のソフトバインディング (来歴情報を探し直すための透かし・指紋) は、AI 生成の根拠にしない', async () => {
      const mark = jumb(
        'c2pa',
        jumb(
          'urn:c2pa:1',
          jumb(
            'c2pa.assertions',
            jumb('c2pa.soft-binding', box('cbor', cbor({ alg: 'com.adobe.trustmark.Q' }))),
          ),
        ),
      );
      const r = await analyzeImage(png([pngChunk('caBX', mark)]));
      const e = r.evidence.find((x) => x.id === 'c2pa-softbinding')!;
      expect(e).toMatchObject({ direction: 'neutral', strength: 'info' });
      expect(e.title).toContain('不可視透かし');
      expect(e.detail).toContain('Adobe Trustmark variant Q');
      expect(['unknown', 'real-likely']).toContain(r.verdict.level);
      expect(r.synthid.status).toBe('unknown');

      const print = jumb(
        'c2pa',
        jumb(
          'urn:c2pa:1',
          jumb(
            'c2pa.assertions',
            jumb('c2pa.soft-binding', box('cbor', cbor({ alg: 'io.iscc.v0' }))),
          ),
        ),
      );
      const f = (await analyzeImage(png([pngChunk('caBX', print)]))).evidence.find(
        (x) => x.id === 'c2pa-softbinding',
      )!;
      expect(f.title).toContain('内容の指紋');
      expect(f.detail).toContain('(指紋)');
    });

    it('c2pa.watermarked アクション (OpenAI 原本と同じ構造) → 透かし宣言として扱う', async () => {
      const actions = jumb(
        'c2pa.actions.v2',
        box(
          'cbor',
          cbor({
            actions: [
              {
                action: 'c2pa.created',
                softwareAgent: { name: 'ChatGPT', version: 'gpt-image' },
                digitalSourceType:
                  'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
              },
              { action: 'c2pa.converted' },
              { action: 'c2pa.watermarked.unbound' },
            ],
          }),
        ),
      );
      const claim = jumb(
        'c2pa.claim.v2',
        box('cbor', cbor({ claim_generator_info: { name: 'OpenAI Media Service API' } })),
      );
      const sig = jumb('c2pa.signature', box('cbor', cbor(['xx OpenAI OpCo, LLC xx'])));
      const r = await analyzeImage(
        png([
          pngChunk(
            'caBX',
            jumb('c2pa', jumb('urn:c2pa:1', jumb('c2pa.assertions', actions), claim, sig)),
          ),
        ]),
      );
      expect(r.evidence[0].id).toBe('synthid-declared');
      expect(r.evidence[0].detail).toContain('c2pa.watermarked.unbound');
      expect(r.evidence.find((e) => e.id === 'c2pa-trained')?.raw).toContain('OpenAI OpCo, LLC');
      expect(r.verdict.level).toBe('ai-certain');
    });

    it('Adobe の AI 編集やカメラ撮影では SynthID と言わない', async () => {
      for (const store of [
        fakeC2pa('trainedAlgorithmicMedia', 'Adobe Firefly', 'Firefly Image 4', 'Adobe'),
        fakeC2pa('digitalCapture', 'Leica M11-P', 'Leica Camera', 'Leica'),
      ]) {
        const r = await analyzeImage(png([pngChunk('caBX', store)]));
        expect(r.synthid.status).toBe('unknown');
        expect(r.evidence.some((e) => e.id.startsWith('synthid'))).toBe(false);
      }
    });

    it('来歴の無い画像は「判定できない」と正直に返す', async () => {
      const r = await analyzeImage(png([]));
      expect(r.synthid.status).toBe('unknown');
      expect(r.synthid.note).toContain('判定できません');
    });
  });

  it('中国の AIGC 暗黙ラベル', async () => {
    const xmp = `<x:xmpmeta><rdf:Description TC260:AIGC="{&quot;Label&quot;:&quot;1&quot;,&quot;ContentProducer&quot;:&quot;001191110000MA01ABCD&quot;,&quot;ProduceID&quot;:&quot;x&quot;}"/></x:xmpmeta>`;
    const r = await analyzeImage(
      png([pngChunk('iTXt', cat(enc('XML:com.adobe.xmp'), [0, 0, 0, 0, 0], enc(xmp)))]),
    );
    const e = r.evidence.find((x) => x.id === 'meta-aigc');
    expect(e?.strength).toBe('definitive');
    expect(e?.detail).toContain('001191110000MA01ABCD');
    const r2 = await analyzeImage(
      png([pngChunk('tEXt', cat(enc('AIGC'), [0], enc('{"Label":"2","ContentProducer":"abc"}')))]),
    );
    expect(r2.evidence.find((x) => x.id === 'meta-aigc')?.strength).toBe('strong');
  });

  it('Software = Picasa は参考情報どまり', async () => {
    const r = await analyzeImage(png([pngChunk('tEXt', cat(enc('Software'), [0], enc('Picasa')))]));
    expect(r.evidence.map((e) => [e.id, e.strength])).toEqual([['meta-google-served', 'info']]);
    expect(r.verdict.level).toBe('unknown');
  });

  describe('JPEG 品質の推定', () => {
    const STD = [
      16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69,
      56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104,
      113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
    ];
    const jpegWithQuality = (q: number) => {
      const scale = q < 50 ? 5000 / q : 200 - 2 * q;
      const table = STD.map((v) => Math.max(1, Math.min(255, Math.floor((v * scale + 50) / 100))));
      return cat([0xff, 0xd8], [0xff, 0xdb], be16(67), [0], table, [0xff, 0xd9]);
    };
    it('量子化テーブルから品質を読み取り、低品質なら注記を出す', async () => {
      for (const q of [95, 75, 50, 30]) {
        const r = await analyzeImage(jpegWithQuality(q));
        const e = r.evidence.find((x) => x.id === 'proc-jpeg');
        if (q >= 85) expect(e).toBeUndefined();
        else {
          const got = Number(/推定品質 (\d+)/.exec(e!.title)![1]);
          expect(Math.abs(got - q)).toBeLessThanOrEqual(2);
          expect(r.verdict.summary).toContain('強めの JPEG 圧縮');
        }
      }
    });
  });
});
