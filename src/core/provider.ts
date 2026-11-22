import type { C2paInfo } from './c2pa';
import type { Evidence, SynthIdStatus, TextEntry } from './types';
import { isRendererTrace } from './verdict';

const PROVIDERS: [RegExp, string][] = [
  [
    /openai|chatgpt|dall[\s·.-]?e|gpt-?4o|gpt-image|\bsora\b|codex/i,
    'OpenAI (ChatGPT / gpt-image / DALL·E)',
  ],
  [/google|gemini|imagen|nano.?banana|\bveo\b/i, 'Google (Gemini / Imagen)'],
  [/firefly|adobe/i, 'Adobe (Firefly)'],
  [/microsoft|bing|designer|copilot/i, 'Microsoft (Designer / Copilot)'],
  [/midjourney|niji/i, 'Midjourney'],
  [/black forest|\bflux\b/i, 'Black Forest Labs (FLUX)'],
  [/stability|stable.?diffusion/i, 'Stability AI (Stable Diffusion)'],
  [/\bgrok\b|\bxai\b/i, 'xAI (Grok)'],
  [/meta ai|\bmeta\b/i, 'Meta AI'],
  [/novelai/i, 'NovelAI'],
  [/ideogram/i, 'Ideogram'],
  [/leonardo/i, 'Leonardo.Ai'],
  [/recraft/i, 'Recraft'],
  [/doubao|jimeng|seedream|bytedance|即梦|豆包/i, 'ByteDance (Seedream / 即梦)'],
  [/runway/i, 'Runway'],
  [/amazon|titan image|nova canvas|bedrock/i, 'Amazon (Titan / Nova Canvas)'],
  [/image playground|apple intelligence/i, 'Apple (Image Playground)'],
  [/galaxy ai|samsung/i, 'Samsung (Galaxy AI)'],
  [/canva/i, 'Canva (Magic Media)'],
  [/tencent|hunyuan|混元/i, 'Tencent (Hunyuan)'],
  [/alibaba|tongyi|通义|\bwan\b/i, 'Alibaba (Tongyi / Wan)'],
  [/baidu|ernie|文心/i, 'Baidu (ERNIE)'],
  [/freepik|krea|\breve\b|luma ai|pika|hailuo|minimax/i, 'その他の生成 AI サービス'],
  [/kling|kuaishou/i, 'Kuaishou (Kling)'],
  [/nvidia|\bcosmos\b/i, 'NVIDIA (Cosmos)'],
  [/kakao|kanana|karlo/i, 'Kakao (Kanana)'],
  [/elevenlabs/i, 'ElevenLabs'],
];

const BY_EVIDENCE: Record<string, string> = {
  'meta-a1111': 'Stable Diffusion WebUI (ローカル生成)',
  'meta-fooocus': 'Fooocus (Stable Diffusion)',
  'meta-comfy': 'ComfyUI (ローカル生成)',
  'meta-novelai': 'NovelAI',
  'meta-invoke': 'InvokeAI (Stable Diffusion)',
  'meta-mj': 'Midjourney',
  'visible-dalle': 'OpenAI (DALL·E 2)',
  'visible-gemini': 'Google (Gemini / Imagen)',
  'visible-gemini-panel': 'Google (Gemini / Imagen)',
};

const SYNTHID_SERVICES = /^(Google|OpenAI)/;

const SYNTHID_ADOPTERS: [RegExp, string][] = [
  [
    /^NVIDIA/,
    'NVIDIA は、build.nvidia.com で提供している Cosmos の出力に SynthID を入れていると公表しています (手元で動かした Cosmos の出力には入りません)。',
  ],
  [/^Kakao/, 'Kakao は、Kanana の画像・動画に 2026 年後半から SynthID を入れると発表しています。'],
  [/^Apple/, 'Apple は、Google の SynthID Detector の対応予定の会社として挙げられています。'],
];

export function matchProvider(names: (string | undefined)[]): string | undefined {
  for (const n of names) {
    if (!n) continue;
    for (const [re, name] of PROVIDERS) if (re.test(n)) return name;
  }
  return undefined;
}

const OFFICIAL =
  'SynthID そのものを確実に確かめるには、公式の検出器を使ってください: Google の SynthID Detector (synthid.com。Google・OpenAI などの SynthID を確認できます)、' +
  'Gemini アプリに画像を渡して「これは Google の AI で作られた?」と尋ねる、または OpenAI の来歴確認 API (下の「SynthID を確実に確かめる」)。';

export function attribute(
  evidence: Evidence[],
  c2pa: C2paInfo | undefined,
  entries: TextEntry[],
): { extra: Evidence[]; synthid: SynthIdStatus } {
  const meta = (key: string) =>
    entries.find((e) => e.key.toLowerCase() === key.toLowerCase())?.value;
  const named = matchProvider([
    ...(c2pa?.generators ?? []),
    ...(c2pa?.actions.map((a) => a.agent) ?? []),
    ...(c2pa?.signers ?? []),
    meta('photoshop:Credit'),
    meta('Software'),
    meta('xmp:CreatorTool'),
    meta('Make'),
    meta('Artist'),
  ]);
  const aiProvenance = evidence.filter(
    (e) =>
      (e.category === 'c2pa' || e.category === 'metadata') &&
      (e.direction === 'ai' || e.direction === 'ai-edit') &&
      (e.strength === 'definitive' || e.strength === 'strong'),
  );
  for (const e of evidence)
    e.provider ??= BY_EVIDENCE[e.id] ?? (aiProvenance.includes(e) ? named : undefined);

  const extra: Evidence[] = [];
  const provider = aiProvenance.map((e) => e.provider).find((p) => p && SYNTHID_SERVICES.test(p));
  const watermarkAction = !!c2pa?.watermarked && !!provider;
  if (
    c2pa?.mentionsSynthId ||
    c2pa?.softBindings.some((s) => /synthid/i.test(s)) ||
    watermarkAction
  ) {
    extra.push({
      id: 'synthid-declared',
      category: 'watermark',
      title: `SynthID: マニフェストが透かしの埋め込みを宣言${named ? ` — ${named}` : ''}`,
      detail:
        watermarkAction && !c2pa.mentionsSynthId
          ? `C2PA マニフェストに「不可視透かしを埋め込んだ」という記録 (${c2pa.actions.find((a) => a.action.startsWith('c2pa.watermarked'))?.action}) があります。${provider?.startsWith('Google') ? 'Google' : 'OpenAI'} が生成画像に入れる不可視透かしは SynthID なので、${provider?.startsWith('Google') ? 'Google' : 'OpenAI'} の SynthID 入りと判断し、AI 生成と判定します。`
          : `C2PA マニフェストに SynthID 透かしの記載があります${c2pa.softBindings.length ? ` (soft binding alg: ${c2pa.softBindings.join(', ')})` : ''}。SynthID は生成 AI の出力にのみ付与されるため、AI 生成と判定します。`,
      strength: 'definitive',
      direction: 'ai',
      provider: named,
    });
    return {
      extra,
      synthid: {
        status: 'provenance',
        provider: named,
        note: 'マニフェストが SynthID の埋め込みを宣言しています。',
      },
    };
  }
  if (provider?.startsWith('Google')) {
    extra.push({
      id: 'synthid-provenance',
      category: 'watermark',
      title: 'SynthID 入り: Google の SynthID',
      detail:
        '来歴情報がこの画像を Google の生成 AI (Gemini / Imagen) の出力だと示しています。Google は生成画像すべてに SynthID を埋め込んでいるため、Google の SynthID 入りと判断し、AI 生成と判定します (画素からの直接検出ではありません)。',
      strength: 'definitive',
      direction: 'ai',
      provider,
    });
    return {
      extra,
      synthid: {
        status: 'provenance',
        provider,
        note: `来歴情報から Google の SynthID 入りと判断しました。${OFFICIAL}`,
      },
    };
  }
  if (provider) {
    const pixels = evidence.filter((e) => e.id.startsWith('canvasprint-'));
    const fixed = pixels.find(
      (e) => e.id === 'canvasprint-openai' || e.id === 'canvasprint-openai-panel',
    );
    const older = pixels.find((e) => /^canvasprint-openai(25|15)/.test(e.id));
    const head =
      '来歴情報は、この画像が OpenAI の生成 AI (ChatGPT / API) の出力であることを示しています。';
    const record =
      'OpenAI は、SynthID を入れた画像のマニフェストに「透かしを埋め込んだ」という記録 (c2pa.watermarked) を付けていますが、この画像のマニフェストには、その記録がありません。';
    if (fixed) {
      return {
        extra,
        synthid: {
          status: 'inferred',
          provider,
          note:
            `${head}マニフェストに透かしの記録はありませんが、画素に、SynthID 入りの ChatGPT の画像に共通する「出力サイズによらない成分」が見つかったので、OpenAI の SynthID 入りと推定します ` +
            `(2026 年 4 月 25 日〜5 月 14 日ごろの ChatGPT の画像は、記録が無いまま、この成分を持っています)。${OFFICIAL}`,
        },
      };
    }
    if (pixels.length === 0) {
      return {
        extra,
        synthid: {
          status: 'unknown',
          provider,
          note: `${head}${record}画素を調べられなかったので、SynthID の有無は判定できません (記録が無くても入っている時期の画像があります)。${OFFICIAL}`,
        },
      };
    }

    const google = pixels.find(
      (e) => e.category === 'watermark' && /^canvasprint-(google|imagen4)/.test(e.id),
    );
    if (google) {
      return {
        extra,
        synthid: {
          status: 'unknown',
          provider: google.provider,
          note:
            `${head}${record}一方、画素には Google の生成画像に共通する固定パターンが見つかりました。Google で生成した画像を OpenAI で編集した画像とみられます。` +
            `元の画像に入っていた Google の SynthID が、編集の後も読み取れるかどうかは分かりません。${OFFICIAL}`,
        },
      };
    }
    return {
      extra,
      synthid: {
        status: 'absent',
        provider,
        note:
          `${head}${record}画素にも、SynthID 入りの画像に共通する成分は見つかりませんでした。SynthID の導入前 (2026 年 4 月まで) に生成された画像か、SynthID を入れない経路で生成された画像とみられます` +
          (older
            ? ` (画素の固定ノイズも、${older.id.startsWith('canvasprint-openai15') ? 'gpt-image-1.5 (2025 年 12 月〜2026 年 4 月)' : '2025 年の GPT-4o の画像生成 / gpt-image-1'} のものです)`
            : '') +
          `。${OFFICIAL}`,
      },
    };
  }

  const canvas = evidence.filter(
    (e) =>
      e.id.startsWith('canvasprint-') && !e.id.endsWith('-hint') && e.id !== 'canvasprint-none',
  );

  const MARKED = ['canvasprint-google', 'canvasprint-imagen4', 'canvasprint-openai'];
  const marked =
    MARKED.map((id) => canvas.find((e) => e.id === id)).find(Boolean) ??
    MARKED.map((id) => canvas.find((e) => e.id === `${id}-panel`)).find(Boolean);

  const companyOf = (p?: string) => (p ?? '').replace(/\s*\(.*$/, '');
  const reworked =
    marked &&
    evidence.find(
      (e) =>
        isRendererTrace(e.id) &&
        !!e.provider &&
        companyOf(e.provider) !== companyOf(marked.provider),
    );
  if (marked && reworked) {
    const who = marked.id.startsWith('canvasprint-openai') ? 'OpenAI' : 'Google';
    return {
      extra,
      synthid: {
        status: 'unknown',
        provider: marked.provider,
        note:
          `${who} の生成画像に共通する固定パターンと、別の生成 AI (${reworked.provider}) が最後に画素を作った痕跡の両方が見つかりました。${who} で生成した画像を、別の生成 AI で編集した画像とみられます。` +
          `元の画像には SynthID が入っていたと考えられますが、編集の後も読み取れるかどうかは分かりません (固定パターンが残っていることは、SynthID が残っていることを意味しません)。${OFFICIAL}`,
      },
    };
  }
  if (marked) {
    const who = marked.id.startsWith('canvasprint-openai') ? 'OpenAI' : 'Google';
    const where = marked.id.endsWith('-panel')
      ? '画像の一部の区画を正規化した座標で'
      : '画像全体を正規化した座標で';
    const why = marked.id.startsWith('canvasprint-imagen4')
      ? 'Imagen 4 の出力に共通するパターンで、Gemini の画像モデルの固定パターンとも一部が共通です。Google は生成画像すべてに SynthID を入れているので、'
      : who === 'OpenAI'
        ? '出力サイズの違う画像から作った鍵でも一致するので、出力サイズごとの固定ノイズではなく、透かし (SynthID) の固定成分とみられます。'
        : 'サイズや縦横比によらず同じ位置に乗り、単色の画像にも乗るので、透かし (SynthID) の固定成分とみられます。';
    return {
      extra,
      synthid: {
        status: 'inferred',
        provider: marked.provider,
        note:
          `${where}、${who} の生成画像に共通する微小な固定パターンが見つかりました。${why}` +
          `${who} の SynthID 入りと推定します (検出器と鍵は非公開のため、SynthID そのものを読んだという確認はできません)。${OFFICIAL}`,
      },
    };
  }

  const legacy = canvas.find((e) => /^canvasprint-openai(25|15)/.test(e.id));
  if (legacy) {
    const era = legacy.id.startsWith('canvasprint-openai15')
      ? 'gpt-image-1.5 の方式 (2025 年 12 月〜2026 年 4 月の ChatGPT・API)'
      : '2025 年の方式 (GPT-4o の画像生成 / gpt-image-1)';
    return {
      extra,
      synthid: {
        status: 'absent',
        provider: legacy.provider,
        note:
          `画素に残る固定ノイズから、OpenAI の ${era} の出力と判断しました。OpenAI が SynthID を入れ始めたのは 2026 年 5 月からで、この方式の画像には SynthID は入っていないとみられます ` +
          `(C2PA の来歴情報が付いていた可能性はありますが、このファイルには残っていません)。${OFFICIAL}`,
      },
    };
  }

  const renderer = canvas.find((e) => /^canvasprint-openai(2a?-|-size)/.test(e.id));
  if (renderer) {
    const cropped =
      renderer.id === 'canvasprint-openai-size' &&
      /切り抜きの位置(と倍率)?を探して/.test(renderer.title);
    return {
      extra,
      synthid: {
        status: 'unknown',
        provider: renderer.provider,
        note:
          '画素に残る固定パターンから、OpenAI の 2026 年の画像生成 (gpt-image-2 の系統) の出力と判断しました。' +
          (cropped
            ? 'ただし、切り抜かれた画像では、出力サイズごとに決まった固定ノイズ (描画処理に由来するとみられるもの) と、2026 年 5 月以降の ChatGPT の画像に共通する「出力サイズによらない成分」(SynthID の固定成分とみられるもの) を区別できません。' +
              `2026 年 5 月以降の ChatGPT の画像なら SynthID が入っていますが、この画像について SynthID の有無は判定できません。${OFFICIAL}`
            : 'ただし、一致したのは出力サイズごとに決まった固定ノイズ (描画処理に由来するとみられるもの) で、2026 年 5 月以降の ChatGPT の画像に共通する「出力サイズによらない成分」(SynthID の固定成分とみられるもの) は見つかっていません。' +
              `SynthID の導入前 (2026 年 4 月まで) の画像か、API で生成された画像か、加工でその成分が消えた画像の可能性があり、SynthID の有無は判定できません。${OFFICIAL}`),
      },
    };
  }

  const sparkle = evidence.find((e) => e.id === 'visible-gemini' && e.strength === 'strong');
  if (sparkle) {
    return {
      extra,
      synthid: {
        status: 'inferred',
        provider: sparkle.provider,
        note:
          '右下に Gemini アプリの可視透かし (スパークル) があります。Google は Gemini で生成・編集した画像すべてに SynthID を入れているため、Google の SynthID 入りと推定します ' +
          `(目に見える印からの推定で、SynthID 自体を読んだわけではありません。印は後から描き足すこともできます)。${OFFICIAL}`,
      },
    };
  }
  const gprint = evidence.find((e) => e.id === 'gridprint-google');
  if (gprint) {
    return {
      extra,
      synthid: {
        status: 'inferred',
        provider: gprint.provider,
        note: `画素に残る 16px 固定パターンが Google の画像生成の出力と一致しました。Google は生成画像すべてに SynthID を入れているため、Google の SynthID 入りと推定します (SynthID 自体を読んだわけではありません)。${OFFICIAL}`,
      },
    };
  }
  const print =
    evidence.find((e) => e.id === 'gridprint-openai') ??
    evidence.find((e) => e.id === 'gridprint-openai-partial');
  if (print) {
    return {
      extra,
      synthid: {
        status: 'inferred',
        provider: print.provider,
        note: `画素に残る生成パイプラインの指紋から OpenAI の出力と判断しました。OpenAI は 2026 年 5 月以降の生成画像すべてに SynthID を入れているため、OpenAI の SynthID 入りと推定します (それ以前の画像なら入っていません。SynthID 自体を読んだわけではありません)。${OFFICIAL}`,
      },
    };
  }

  const vae = evidence.find((e) => e.id.startsWith('vaetile-'));
  if (vae) {
    return {
      extra,
      synthid: {
        status: 'unknown',
        note:
          `画素に残る${vae.id.endsWith('16') ? '生成時の' : '復号器の'}指紋は「${vae.provider}」のものです。Stable Diffusion・FLUX・Midjourney・Seedream (ByteDance)・Runway は SynthID の採用を公表していないので、` +
          'この画像に SynthID は入っていないと考えられます (公式の検出器でも検出されないはずです)。SynthID が無いことは、AI 生成でないことを意味しません。',
      },
    };
  }

  const adopter = aiProvenance
    .map((e) => e.provider)
    .find((p) => p && SYNTHID_ADOPTERS.some(([re]) => re.test(p)));
  if (adopter) {
    const why = SYNTHID_ADOPTERS.find(([re]) => re.test(adopter))![1];
    return {
      extra,
      synthid: {
        status: 'unknown',
        provider: adopter,
        note:
          `来歴情報は、この画像が ${adopter} の生成物であることを示しています。${why}` +
          '本ツールはこの会社の画像の指紋を持っていないので、SynthID の有無を画素から判定することはできません。' +
          'Google の SynthID Detector (synthid.com) は、Google 以外の採用各社 (OpenAI・NVIDIA・Kakao) の SynthID も確認できます。下の「SynthID を確実に確かめる」から開いてください。',
      },
    };
  }
  return {
    extra,
    synthid: {
      status: 'unknown',
      note: `SynthID の有無は判定できませんでした。SynthID の検出器と鍵は Google / OpenAI だけが持っており、来歴情報 (C2PA・IPTC) が削除された画像では第三者が検出する方法がありません。${OFFICIAL}`,
    },
  };
}
