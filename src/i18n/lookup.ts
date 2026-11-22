export type Dictionary = { readonly [key: string]: unknown };

export function lookup(messages: Dictionary, key: string): string {
  let node: unknown = messages;

  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) break;
    node = (node as Dictionary)[part];
  }

  if (typeof node !== 'string') throw new Error(`i18n: "${key}" is not a string`);

  return node;
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
}
