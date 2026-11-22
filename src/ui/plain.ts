import type { Evidence, SynthIdStatus, Verdict } from '../core/types';
import { type Messages, currentLang, makerName, phrase, t } from '../i18n';

export interface PlainText {
  headline: string;
  note: string;
}

export type Tone = 'ai' | 'part' | 'none';

type EvidenceKey = keyof Messages['evidence'];

const RULES: readonly [RegExp, EvidenceKey][] = [
  [/^(c2pa-trained|meta-dst$)/, 'recordAi'],
  [/^(c2pa-composite|meta-dst-composite|meta-credit-edit)/, 'recordEdit'],
  [/^(c2pa-capture|meta-dst-capture)/, 'recordCamera'],
  [/^(c2pa-softbinding|synthid-)/, 'recordWatermark'],
  [/^c2pa-/, 'record'],
  [/^(meta-(a1111|comfy|fooocus|invoke|novelai|mj)|stealth-)/, 'generator'],
  [/^meta-aigc/, 'label'],
  [/^meta-credit/, 'credit'],
  [/^meta-software/, 'software'],
  [/^meta-camera/, 'cameraInfo'],
  [/^canvasprint-deep-none/, 'deepNone'],
  [/^canvasprint-none/, 'none'],
  [/^(canvasprint|gridprint)-.*-hint$/, 'hint'],
  [/^(canvasprint|gridprint)-.*-(panel|partial)$/, 'part'],
  [/^(canvasprint|gridprint)-/, 'pattern'],
  [/^vaetile-/, 'tile'],
  [/^visible-gemini/, 'geminiLogo'],
  [/^visible-dalle/, 'dalleMark'],
  [/^filename-/, 'filename'],
  [/^size-/, 'size'],
  [/^(lattice|spec)-/, 'lattice'],
];

const TONES: Record<Verdict['level'], Tone> = {
  'ai-certain': 'ai',
  'ai-likely': 'ai',
  'ai-possible': 'part',
  'ai-edit': 'part',
  'real-likely': 'none',
  unknown: 'none',
};

function evidenceKey(e: Evidence): EvidenceKey | undefined {
  const rule = RULES.find(([pattern]) => pattern.test(e.id));
  if (rule) return rule[1];

  if (e.category === 'watermark') return 'watermark';
  if (e.category === 'metadata' && e.direction !== 'neutral') return 'metadata';

  return currentLang() === 'ja' ? undefined : 'other';
}

export function plainEvidence(e: Evidence): PlainText {
  const key = evidenceKey(e);
  if (!key) return { headline: e.title, note: '' };

  const text = t.evidence[key];
  const maker = makerName(e.provider);

  return {
    headline: phrase(text.headline, { maker }),
    note: phrase(text.note, { maker }),
  };
}

export function plainVerdict(v: Verdict): PlainText {
  const [first, last] = v.makers.map(makerName);
  const values = { maker: first ?? '', first: first ?? '', last: last ?? '' };
  const label =
    (v.kind === 'made' || v.kind === 'likely' || v.kind === 'part') && !first
      ? t.verdict[`${v.kind}Unnamed`]
      : t.verdict[v.kind];
  const sentences = [t.summary[v.kind], ...v.hints.map((hint) => t.summary[hint])];

  return {
    headline: phrase(label, values),
    note: phrase(sentences.join(currentLang() === 'ja' ? '' : ' '), values),
  };
}

export function toneOf(v: Verdict): Tone {
  return TONES[v.level];
}

export function strengthLabel(e: Evidence): string {
  return e.direction === 'real' ? t.strength.real : t.strength[e.strength];
}

export function synthIdLabel(status: SynthIdStatus): string {
  if (status.status === 'unknown' && status.provider) return t.synthid.official;

  return t.synthid[status.status];
}
