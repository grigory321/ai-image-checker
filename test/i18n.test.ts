import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { ja } from '../src/i18n/ja';
import { type Dictionary, fill, lookup } from '../src/i18n/lookup';
import { ru } from '../src/i18n/ru';

const TABLES: Record<string, Dictionary> = { ja, en, ru };

function strings(node: unknown, path = ''): [string, string][] {
  if (typeof node === 'string') return [[path, node]];
  if (typeof node !== 'object' || node === null) return [];

  return Object.entries(node).flatMap(([key, value]) =>
    strings(value, path ? `${path}.${key}` : key),
  );
}

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);

describe('文章の辞書', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const keys = [...html.matchAll(/data-i18n(?:-label|-content)?="([^"]+)"/g)].map((m) => m[1]);

  it('index.html が指すキーは、どの言語にも文章がある', () => {
    expect(keys.length).toBeGreaterThan(50);

    for (const [name, table] of Object.entries(TABLES)) {
      for (const key of keys) expect(lookup(table, key), `${name}: ${key}`).not.toBe('');
    }
  });

  it('index.html は文章を持たない (辞書だけに書く)', () => {
    const body = html.slice(html.indexOf('<body>'), html.indexOf('<script>'));

    expect(body.replace(/<[^>]+>/g, '').match(/[ぁ-んァ-ヶ一-龥]+/g)).toEqual(['日本語']);
  });

  it('差し込む値の名前は、どの言語でも同じ', () => {
    const base = new Map(strings(ja));

    for (const table of [en, ru]) {
      for (const [path, text] of strings(table)) {
        expect(placeholders(text).sort(), path).toEqual(placeholders(base.get(path)!).sort());
      }
    }
  });

  it('英語とロシア語に、日本語が残っていない', () => {
    for (const table of [en, ru]) {
      for (const [path, text] of strings(table)) expect(text, path).not.toMatch(/[ぁ-んァ-ヶ]/);
    }
  });

  it('存在しないキーは、その場で分かる', () => {
    expect(() => lookup(ja, 'hero.missing')).toThrow();
    expect(fill('{n} 件', { n: 3 })).toBe('3 件');
  });
});
