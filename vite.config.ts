import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

import { ja } from './src/i18n/ja';
import { lookup } from './src/i18n/lookup';

const attribute = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

function staticText(): Plugin {
  return {
    name: 'static-text',
    transformIndexHtml: (html) =>
      html
        .replace(/(data-i18n="([^"]+)"[^>]*>)(?=<\/)/g, (_, open: string, key: string) => {
          return open + lookup(ja, key);
        })
        .replace(/data-i18n-label="([^"]+)"/g, (all, key: string) => {
          return `${all} aria-label="${attribute(lookup(ja, key))}"`;
        })
        .replace(/data-i18n-content="([^"]+)"/g, (all, key: string) => {
          return `${all} content="${attribute(lookup(ja, key))}"`;
        }),
  };
}

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  plugins: [staticText()],

  test: { testTimeout: 30000, maxWorkers: 2, minWorkers: 1 },
});
