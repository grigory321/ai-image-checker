import type { Evidence, Verdict, VerdictHint } from './types';

const W = { definitive: 99, strong: 88, moderate: 62, weak: 22, info: 0 } as const;

export const isRendererTrace = (id: string) =>
  id.startsWith('vaetile-') || /^canvasprint-openai(25|15|2a?-|-size)/.test(id);

export const isFramePattern = (id: string) =>
  /^canvasprint-(google|imagen4|openai)(-panel)?$/.test(id);

export function decide(evidence: Evidence[], processingNotes: string[] = []): Verdict {
  const caveat = processingNotes.length
    ? ` この画像には「${processingNotes.join('」「')}」の特徴があり、透かしや指紋が消えている可能性が高いため、AI 生成でないとは言えません。`
    : '';
  const ai = evidence.filter((e) => e.direction === 'ai');
  const edit = evidence.filter((e) => e.direction === 'ai-edit');
  const real = evidence.filter((e) => e.direction === 'real' && e.strength !== 'info');
  const count = (list: Evidence[], s: Evidence['strength']) =>
    list.filter((e) => e.strength === s).length;

  const all = [...ai, ...edit].map((e) => W[e.strength]).sort((a, b) => b - a);
  let score = 0;
  for (const w of all) score += (100 - score) * (w / 100) * (score === 0 ? 1 : 0.5);
  score = Math.round(score);
  const rank = ['definitive', 'strong', 'moderate'];
  const source =
    [
      ...new Set(
        [...ai, ...edit]
          .filter((e) => e.provider && rank.includes(e.strength))
          .sort((a, b) => rank.indexOf(a.strength) - rank.indexOf(b.strength))
          .map((e) => e.provider as string),
      ),
    ].join(' / ') || undefined;

  const maker = source?.split(' / ')[0].replace(/\s*\(.*$/, '');
  const makers = maker ? [maker] : [];
  const processed: VerdictHint[] = processingNotes.length ? ['processed'] : [];

  const company = (e: Evidence) => (e.provider ?? '').replace(/\s*\(.*$/, '');
  const usable = (e: Evidence) =>
    e.category === 'watermark' && rank.includes(e.strength) && !!e.provider;
  const last = ai.find((e) => usable(e) && isRendererTrace(e.id));
  const first =
    last && ai.find((e) => usable(e) && isFramePattern(e.id) && company(e) !== company(last));
  if (last && first) {
    return {
      level: count(ai, 'definitive') > 0 ? 'ai-certain' : 'ai-likely',
      kind: 'reworked',
      makers: [company(first), company(last)],
      hints: [],
      label: `${company(first)} の生成画像を ${company(last)} で加工した画像とみられます`,
      summary:
        `${company(first)} の画像に共通する模様と、${company(last)} の画像に共通する指紋の両方が見つかりました。` +
        `${company(first)} で作った画像を、${company(last)} で編集したものとみられます。どちらの場合も AI が作った画像です。`,
      score,
      source,
    };
  }
  if (count(ai, 'definitive') > 0) {
    return {
      level: 'ai-certain',
      kind: 'made',
      makers,
      hints: [],
      label: maker ? `${maker} で作成されています` : 'AI 生成画像です',
      summary:
        'ファイルの記録、透かし、または画素に残る模様から、AI が作った画像だと確かめられました。',
      score,
      source,
    };
  }
  if (count(ai, 'strong') > 0) {
    return {
      level: 'ai-likely',
      kind: 'likely',
      makers,
      hints: [],
      label: maker ? `${maker} で作成された可能性が高い` : 'AI 生成の可能性が高い',
      summary: '生成 AI の画像に共通する、はっきりした手がかりが見つかりました。',
      score,
      source,
    };
  }
  if (edit.length > 0) {
    if (edit.some((e) => e.id.startsWith('gridprint') || e.id.endsWith('-panel'))) {
      return {
        level: 'ai-edit',
        kind: 'part',
        makers,
        hints: [],
        label: maker
          ? `${maker} の生成画像を含みます (一部の領域)`
          : 'AI 生成画像を含みます (一部の領域)',
        summary:
          '画像の一部に、生成 AI の画像に共通する模様が見つかりました。AI が作った画像を並べたり貼り込んだりしたものか、加工で一部の手がかりが消えたものとみられます。全体が AI 生成とは限りません。',
        score,
        source,
      };
    }
    return {
      level: 'ai-edit',
      kind: 'edited',
      makers: [],
      hints: [],
      label: 'AI による編集を含みます',
      summary: '生成 AI で一部を編集したという記録があります。全体が AI 生成とは限りません。',
      score,
      source,
    };
  }
  if (count(ai, 'moderate') > 0) {
    return {
      level: 'ai-possible',
      kind: 'possible',
      makers,
      hints: [],
      label: 'AI 生成の疑いあり',
      summary: '生成 AI の画像に似た手がかりがありますが、断定できる強さではありません。',
      score,
      source,
    };
  }
  if (real.length > 0) {
    return {
      level: 'real-likely',
      kind: 'camera',
      makers: [],
      hints: [],
      label: 'AI 生成の痕跡なし (実写の傍証あり)',
      summary:
        'カメラで撮影したという記録があり、AI 生成を示す手がかりは見つかりませんでした。ただし、記録は書き換えられることがあります。',
      score: Math.max(0, score - 15),
    };
  }
  if (ai.length > 0) {
    const named = ai.some((e) => e.id.startsWith('filename-'));
    const statistical = ai.some((e) => !e.id.startsWith('filename-'));
    return {
      level: 'unknown',
      kind: 'weak',
      makers: [],
      hints: [
        ...(named ? (['named'] as const) : []),
        ...(statistical ? (['statistical'] as const) : []),
        ...processed,
      ],
      label: '確かな痕跡は見つかりません (弱い兆候のみ)',
      summary:
        '判定に使える手がかりは見つかりませんでした。' +
        (statistical
          ? '弱い兆候はありますが、写真でも数 % の画像に現れるもので、これだけでは AI 生成とは言えません。'
          : '') +
        (named
          ? 'ファイル名は生成 AI のサービスが付ける形ですが、ファイル名は自由に変えられるので、これだけでは AI 生成とは言えません。'
          : '') +
        'ただし、実写の証明でもありません。' +
        caveat,
      score,
    };
  }
  return {
    level: 'unknown',
    kind: 'none',
    makers: [],
    hints: processed,
    label: 'AI 生成の痕跡は見つかりません',
    summary:
      '既知の透かしや来歴情報、画素の模様は見つかりませんでした。保存し直しやスクリーンショットで手がかりは消えるので、実写の証明にはなりません。' +
      caveat,
    score,
  };
}
