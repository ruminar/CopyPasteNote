// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { catalog, locales, mockI18n } from './i18n-fixture.js';

test('all ten catalogues cover the manifest and runtime keys with consistent placeholders', async () => {
  const root = new URL('../extension/', import.meta.url);
  const files = (await readdir(root)).filter((file) => /\.(?:js|html|json)$/.test(file));
  const sources = await Promise.all(files.map((file) => readFile(new URL(file, root), 'utf8')));
  const references = /__MSG_([a-zA-Z0-9]+)__|data-i18n(?:-placeholder)?="([a-zA-Z0-9]+)"|\b(?:message|localize|warnings\.add)\('([a-zA-Z0-9]+)'/g;
  const used = new Set(sources.flatMap((source) => Array.from(source.matchAll(references),
    ([, manifest, markup, script]) => manifest ?? markup ?? script)));
  const english = catalog('en');
  assert.deepEqual(Object.keys(english).sort(), [...used].sort());

  for (const locale of locales) {
    const messages = catalog(locale);
    assert.deepEqual(Object.keys(messages).sort(), [...used].sort(), locale);
    assert.equal(messages.locale.message, locale.replace('_', '-'));
    assert.equal(messages.extensionName.message, locale === 'ja' ? 'コピペnote' : 'CopyPasteNote');
    assert.ok(messages.extensionDescription.message.length <= 132, locale);

    for (const [key, entry] of Object.entries(messages)) {
      const label = `${locale}.${key}`;
      assert.ok(typeof entry.message === 'string' && entry.message.trim(), label);
      const placeholders = entry.placeholders ?? {};
      assert.deepEqual(placeholders, english[key].placeholders ?? {}, label);
      const tokens = [...entry.message.matchAll(/\$([a-z][a-z0-9_]*)\$/gi)].map((match) => match[1].toLowerCase());
      assert.deepEqual([...new Set(tokens)].sort(), Object.keys(placeholders).sort(), label);
      assert.doesNotMatch(entry.message.replace(/\$[a-z][a-z0-9_]*\$/gi, ''), /\$/, label);
      for (const { content } of Object.values(placeholders)) assert.match(content, /^\$[1-9]$/, label);
    }
  }
});

test('localizes labels and placeholders in the page and destination template', async () => {
  const heading = { dataset: { i18n: 'settingsHeading' } };
  const templateLabel = { dataset: { i18n: 'destinationTitle' } };
  const input = { dataset: { i18nPlaceholder: 'destinationColorPlaceholder' } };
  const template = {
    content: { querySelectorAll: (selector) => selector === '[data-i18n]' ? [templateLabel] : [input] },
  };
  const nodes = { '[data-i18n]': [heading], '[data-i18n-placeholder]': [], template: [template] };
  globalThis.document = { documentElement: {}, querySelectorAll: (selector) => nodes[selector] };
  globalThis.chrome = { i18n: mockI18n('es') };
  const { localizePage, message } = await import('../dist/chrome/i18n.js');
  assert.equal(localizePage(), 'es');
  assert.equal(document.documentElement.lang, 'es');
  assert.equal(heading.textContent, 'Configuración de CopyPasteNote');
  assert.equal(templateLabel.textContent, 'Título del botón');
  assert.match(input.placeholder, /Ejemplo: #008000/);
  assert.equal(message('destinationError', ['2', 'Detalle.']), 'Destino 2: Detalle.');

  globalThis.chrome.i18n = mockI18n('it');
  assert.equal(localizePage(), 'en');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(templateLabel.textContent, 'Button title');
});
