import { ascii4, latin1, truncate, u32be, utf8 } from './bytes';
import { describeSoftBinding } from './softbinding';
import { decodeCbor, type Cbor } from './cbor';
import type { Evidence } from './types';

interface Content {
  label: string;
  value: Cbor;
}

export interface C2paInfo {
  generators: string[];
  actions: { action: string; agent?: string; sourceType?: string }[];
  softBindings: string[];
  signers: string[];
  mentionsSynthId: boolean;

  watermarked: boolean;
}

const DST = 'digitalsourcetype/';
const AI_VENDOR =
  /openai|chatgpt|dall[\s·.-]?e|gpt-?4o|gpt-image|sora|imagen|gemini|nano.?banana|google|firefly|bing image creator|microsoft designer|copilot|midjourney|stability|stable diffusion|flux|black forest|ideogram|leonardo|recraft|titan image|nova canvas|image playground|galaxy ai|hunyuan|tongyi|magic media|freepik|krea|grok|xai|meta ai|runway|kling|nvidia|cosmos|kakao|kanana|elevenlabs|seedream|adobe express/i;
const SIGNER_NAMES = [
  'OpenAI OpCo, LLC',
  'OpenAI',
  'Google LLC',
  'Google',
  'Adobe',
  'Microsoft',
  'Truepic',
  'Meta',
  'Amazon',
  'Leica',
  'Sony',
  'Nikon',
  'Canon',
  'Samsung',
  'Black Forest Labs',
  'Stability AI',
  'xAI',
  'TikTok',
  'NVIDIA',
  'Kakao',
  'Apple',
];

function walk(
  b: Uint8Array,
  start: number,
  end: number,
  label: string,
  out: Content[],
  sig: Uint8Array[],
  depth = 0,
): void {
  let o = start;
  while (o + 8 <= end && depth < 16) {
    let len = u32be(b, o);
    const type = ascii4(b, o + 4);
    let body = o + 8;
    if (len === 1) {
      len = u32be(b, o + 8) * 2 ** 32 + u32be(b, o + 12);
      body = o + 16;
    } else if (len === 0) len = end - o;
    if (len < 8 || o + len > end) break;
    const stop = o + len;
    if (type === 'jumb') {
      let childLabel = label;
      if (ascii4(b, body + 4) === 'jumd') {
        const dStart = body + 8;
        const toggles = b[dStart + 16];
        if (toggles & 2) {
          const z = b.indexOf(0, dStart + 17);
          if (z > 0 && z < stop) childLabel = latin1(b, dStart + 17, z);
        }
      }
      walk(b, body, stop, childLabel, out, sig, depth + 1);
    } else if (type === 'cbor') {
      if (label.startsWith('c2pa.signature')) sig.push(b.subarray(body, stop));
      try {
        out.push({ label, value: decodeCbor(b.subarray(body, stop)) });
      } catch {}
    } else if (type === 'json') {
      try {
        out.push({ label, value: JSON.parse(utf8(b.subarray(body, stop))) as Cbor });
      } catch {}
    } else if (type === 'c2cs') {
      sig.push(b.subarray(body, stop));
    }
    o = stop;
  }
}

const isObj = (v: Cbor | undefined): v is { [k: string]: Cbor } =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Uint8Array);
const str = (v: Cbor | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

export function parseC2pa(stores: Uint8Array[]): C2paInfo | undefined {
  if (stores.length === 0) return undefined;
  const contents: Content[] = [];
  const sigs: Uint8Array[] = [];
  let mentionsSynthId = false;
  for (const s of stores) {
    walk(s, 0, s.length, '', contents, sigs);
    if (/synthid/i.test(latin1(s))) mentionsSynthId = true;
  }
  const info: C2paInfo = {
    generators: [],
    actions: [],
    softBindings: [],
    signers: [],
    mentionsSynthId,
    watermarked: false,
  };
  const addGen = (g?: string) => {
    if (g && !info.generators.includes(g)) info.generators.push(g);
  };
  const genInfo = (v: Cbor | undefined) => {
    if (isObj(v)) addGen([str(v.name), str(v.version)].filter(Boolean).join(' '));
  };

  for (const { label, value } of contents) {
    if (!isObj(value)) continue;
    if (label.startsWith('c2pa.claim')) {
      addGen(str(value.claim_generator));
      const gi = value.claim_generator_info;
      if (Array.isArray(gi)) gi.forEach(genInfo);
      else genInfo(gi);
    } else if (label.startsWith('c2pa.actions') && Array.isArray(value.actions)) {
      for (const a of value.actions) {
        if (!isObj(a)) continue;
        const sa = a.softwareAgent;
        const agent =
          str(sa) ??
          (isObj(sa) ? [str(sa.name), str(sa.version)].filter(Boolean).join(' ') : undefined);
        const params = isObj(a.parameters) ? a.parameters : undefined;
        const sourceType = str(a.digitalSourceType) ?? str(params?.digitalSourceType);
        info.actions.push({ action: str(a.action) ?? '?', agent: agent || undefined, sourceType });
      }
    } else if (label.startsWith('c2pa.soft-binding')) {
      info.softBindings.push(str(value.alg) ?? 'unknown');
    }
  }
  for (const s of sigs) {
    const text = latin1(s);
    for (const name of SIGNER_NAMES)
      if (text.includes(name) && !info.signers.includes(name)) info.signers.push(name);
  }

  if (info.signers.includes('Google LLC'))
    info.signers = info.signers.filter((n) => n !== 'Google');
  if (info.signers.includes('OpenAI OpCo, LLC'))
    info.signers = info.signers.filter((n) => n !== 'OpenAI');
  info.watermarked = info.actions.some((a) => a.action.startsWith('c2pa.watermarked'));
  return info;
}

export function c2paEvidence(info: C2paInfo | undefined): Evidence[] {
  if (!info) return [];
  const ev: Evidence[] = [];
  const who = [
    ...info.generators,
    ...info.actions.map((a) => a.agent).filter((a): a is string => !!a),
  ];
  const uniqWho = [...new Set(who)];
  const types = info.actions
    .map((a) => a.sourceType?.split(DST)[1] ?? a.sourceType)
    .filter((t): t is string => !!t);
  const raw = [
    `生成元 (claim_generator): ${info.generators.join(', ') || '不明'}`,
    `署名者 (証明書内の組織名): ${info.signers.join(', ') || '不明'}`,
    ...info.actions.map(
      (a) =>
        `action: ${a.action}${a.agent ? ` / agent: ${a.agent}` : ''}${a.sourceType ? ` / ${a.sourceType}` : ''}`,
    ),
    ...info.softBindings.map((s) => `soft-binding alg: ${s}`),
  ].join('\n');
  const caveat = '※ 署名の暗号学的検証は行っていません(内容の読み取りのみ)。';

  const has = (t: string) => types.some((x) => x.toLowerCase() === t.toLowerCase());
  if (has('trainedAlgorithmicMedia')) {
    ev.push({
      id: 'c2pa-trained',
      category: 'c2pa',
      title: 'C2PA: 「AI が生成したメディア」と明記',
      detail: `Content Credentials に digitalSourceType = trainedAlgorithmicMedia が記録されています。生成元: ${truncate(uniqWho.join(', ') || '不明', 160)}。${caveat}`,
      strength: 'definitive',
      direction: 'ai',
      raw,
    });
  } else if (has('compositeWithTrainedAlgorithmicMedia')) {
    ev.push({
      id: 'c2pa-composite',
      category: 'c2pa',
      title: 'C2PA: AI 生成要素を含む合成・編集',
      detail: `digitalSourceType = compositeWithTrainedAlgorithmicMedia (生成 AI による塗りつぶし・編集など)。ツール: ${truncate(uniqWho.join(', ') || '不明', 160)}。${caveat}`,
      strength: 'strong',
      direction: 'ai-edit',
      raw,
    });
  } else if (
    uniqWho.some((w) => AI_VENDOR.test(w)) ||
    info.signers.some((s) => /OpenAI|Black Forest|Stability|xAI/.test(s))
  ) {
    ev.push({
      id: 'c2pa-vendor',
      category: 'c2pa',
      title: 'C2PA: 生成 AI 関連ツールの来歴情報',
      detail: `Content Credentials の生成元/署名者に生成 AI サービスの名前があります: ${truncate([...uniqWho, ...info.signers].join(', '), 200)}。${caveat}`,
      strength: 'strong',
      direction: 'ai',
      raw,
    });
  } else if (has('digitalCapture')) {
    ev.push({
      id: 'c2pa-capture',
      category: 'c2pa',
      title: 'C2PA: カメラで撮影されたと記録',
      detail: `digitalSourceType = digitalCapture。署名者: ${info.signers.join(', ') || '不明'}。${caveat}`,
      strength: 'moderate',
      direction: 'real',
      raw,
    });
  } else {
    ev.push({
      id: 'c2pa-present',
      category: 'c2pa',
      title: 'C2PA マニフェストあり (AI 生成の記載なし)',
      detail: `Content Credentials が埋め込まれていますが、AI 生成を示す記載は見つかりませんでした。生成元: ${truncate(uniqWho.join(', ') || '不明', 160)}`,
      strength: 'info',
      direction: 'neutral',
      raw,
    });
  }
  if (info.mentionsSynthId) {
    ev.push({
      id: 'c2pa-softbinding',
      category: 'watermark',
      title: 'C2PA: SynthID 透かしへの言及あり',
      detail: `マニフェストが、画素に埋め込まれた不可視透かし (SynthID) の存在を宣言しています${info.softBindings.length ? ` (alg: ${info.softBindings.join(', ')})` : ''}。SynthID は生成 AI の出力に付けられる透かしです。`,
      strength: 'strong',
      direction: 'ai',
      raw,
    });
  } else if (info.softBindings.length > 0) {
    const list = info.softBindings.map(describeSoftBinding);
    const marks = list.some((b) => b.kind !== 'f');
    ev.push({
      id: 'c2pa-softbinding',
      category: 'c2pa',
      title: `C2PA: ソフトバインディング (${marks ? '不可視透かし' : '内容の指紋'}) の宣言あり`,
      detail:
        `マニフェストが、来歴情報を探し直すための${marks ? '不可視透かしや指紋' : '指紋'}を宣言しています: ${list.map((b) => b.text).join('、')}。` +
        'これはファイルから来歴情報が外れても照合できるようにする仕組みで、カメラの写真や通常の編集にも使われます。AI 生成かどうかを示すものではありません。',
      strength: 'info',
      direction: 'neutral',
      raw,
    });
  }
  return ev;
}
