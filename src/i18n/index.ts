import { en } from './en';
import { type Messages, ja } from './ja';
import { fill, lookup } from './lookup';
import { ru } from './ru';

export { fill };
export type { Messages };

export const LANGS = ['ja', 'en', 'ru'] as const;
export type Lang = (typeof LANGS)[number];

const TABLE: Record<Lang, Messages> = { ja, en, ru };
const STORE = 'aic.lang';

const isLang = (value: unknown): value is Lang => LANGS.includes(value as Lang);

function saved(): string | null {
  try {
    return localStorage.getItem(STORE);
  } catch {
    return null;
  }
}

function detect(): Lang {
  const asked = new URLSearchParams(location.search).get('lang');
  if (isLang(asked)) return asked;

  const stored = saved();
  if (isLang(stored)) return stored;

  for (const tag of navigator.languages ?? [navigator.language]) {
    const base = tag.toLowerCase().split('-')[0];
    if (isLang(base)) return base;
  }

  return 'en';
}

const listeners = new Set<() => void>();

let current: Lang = detect();

export let t: Messages = TABLE[current];

export const currentLang = (): Lang => current;

export function onLangChange(listener: () => void): void {
  listeners.add(listener);
}

export function applyStatic(root: ParentNode = document): void {
  document.documentElement.lang = current;
  document.title = t.meta.title;

  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
    el.innerHTML = lookup(t, el.dataset.i18n!);
  }

  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-label]')) {
    el.setAttribute('aria-label', lookup(t, el.dataset.i18nLabel!));
  }

  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-content]')) {
    el.setAttribute('content', lookup(t, el.dataset.i18nContent!));
  }

  for (const el of root.querySelectorAll<HTMLElement>('[data-lang]')) {
    el.setAttribute('aria-pressed', String(el.dataset.lang === current));
  }
}

export function setLang(next: Lang): void {
  if (next === current) return;

  current = next;
  t = TABLE[next];

  try {
    localStorage.setItem(STORE, next);
  } catch {
    return;
  } finally {
    applyStatic();
    for (const listener of listeners) listener();
  }
}

export function localName(name: string): string {
  if (current === 'ja') return name;

  const n = t.names;

  return name
    .replace('その他の生成 AI サービス', n.other)
    .replace(/^(.+?) 系(のモデル)?/, (_, family: string) => fill(n.family, { name: family }))
    .replace('ローカル生成', n.local)
    .replace('標準の', n.standard)
    .replace('復号器', n.decoder)
    .replace(/ など/g, n.etc)
    .replace(/・/g, n.separator);
}

export function makerName(name: string | undefined): string {
  return name ? localName(name.replace(/\s*\(.*$/, '').trim()) : t.names.ai;
}

export function phrase(template: string, values: Record<string, string | number>): string {
  const text = fill(template, values);

  return current === 'ja'
    ? text.replace(/([\u3040-\u30ff\u4e00-\u9fff]) (?=[\u3040-\u309f])/g, '$1')
    : text;
}
