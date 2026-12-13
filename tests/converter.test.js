// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';

test('updates the preview and clipboard output for a table without changing the original', async () => {
  const elements = new Map();
  const table = '| Name | Value |\n| --- | --- |\n| A | 1 |';
  const badge = '[image](https://www.google.com/s2/favicons?domain=bookwalker.jp&sz=32)\n\n電子書籍ストア | BOOK☆WALKER+2';
  const articleUrl = 'https://note.com/example/n/n123';
  const citation = `[note（ノート）](${articleUrl}?utm_source=chatgpt.com)`;
  const original = `${table}\n\n${badge}\n<https://example.org/p?utm_source=chatgpt.com&keep=1>\n\n本文${citation}${citation}[cite: 1]。`;
  const link = '<p><a href="https://example.org/p?keep=1">https://example.org/p?keep=1</a></p>';
  let settingChanged;
  let settings = {};
  let clipboard;
  globalThis.document = {
    getElementById(id) {
      if (!elements.has(id)) {
        const handlers = new Map();
        elements.set(id, {
          value: '', handlers,
          addEventListener(type, handler) { handlers.set(type, handler); },
          replaceChildren(...nodes) { this.html = nodes.join(''); },
        });
      }
      return elements.get(id);
    },
  };
  globalThis.window = { addEventListener() {} };
  globalThis.DOMParser = class {
    parseFromString(html) { return { body: { querySelectorAll: () => [], childNodes: [html] } }; }
  };
  globalThis.ClipboardItem = class {
    constructor(formats) { this.formats = formats; }
  };
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: { write: async ([item]) => { clipboard = item.formats; } },
  });
  globalThis.chrome = {
    storage: { local: { get: async () => ({ settings }) }, onChanged: { addListener(handler) { settingChanged = handler; } } },
    runtime: { sendMessage: async () => ({}) },
  };

  await import('../dist/edge/converter.js');
  await setImmediate();
  elements.get('source').value = original;
  const copy = elements.get('copy').handlers.get('click');
  await copy();
  assert.equal(elements.get('preview').html, `<pre><code>${table}</code></pre>${link}<p>本文。</p><p>${articleUrl}</p>`);
  assert.equal(await clipboard['text/html'].text(), elements.get('preview').html);

  settings = { copyTableFormat: 'html-table' };
  settingChanged({ settings: { newValue: settings } }, 'local');
  await setImmediate();
  assert.equal(elements.get('source').value, original);
  assert.match(elements.get('preview').html, /<table>/);
  await copy();
  assert.equal(await clipboard['text/html'].text(), elements.get('preview').html);
  assert.equal(await clipboard['text/plain'].text(), `${table}\n\nhttps://example.org/p?keep=1\n\n本文。\n${articleUrl}`);
});
