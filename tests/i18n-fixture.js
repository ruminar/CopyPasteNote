// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export const locales = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt_BR', 'ru', 'zh_CN', 'zh_TW'];

export function catalog(locale) {
  const path = new URL(`../dist/chrome/_locales/${locale}/messages.json`, import.meta.url);
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function mockI18n(locale = 'ja') {
  const fallback = catalog('en');
  const messages = locales.includes(locale) ? catalog(locale) : fallback;
  return {
    getMessage(key, substitutions = []) {
      const entry = messages[key] ?? fallback[key];
      assert.ok(entry, `Missing message key: ${key}`);
      return entry.message.replace(/\$([a-z][a-z0-9_]*)\$/gi, (_, name) => {
        const placeholder = entry.placeholders?.[name.toLowerCase()];
        assert.ok(placeholder, `Missing placeholder: ${key}.${name}`);
        const position = Number(placeholder.content.slice(1));
        assert.ok(position > 0 && position <= substitutions.length, `Missing substitution: ${key}.${name}`);
        return substitutions[position - 1];
      });
    },
  };
}
