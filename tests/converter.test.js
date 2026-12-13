// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';

test('applies the selected table format immediately in its own tab and remembers it in new tabs', async () => {
  const table = '| Name | Value |\n| --- | --- |\n| A | 1 |';
  const badge = '[image](https://www.google.com/s2/favicons?domain=bookwalker.jp&sz=32)\n\n電子書籍ストア | BOOK☆WALKER+2';
  const articleUrl = 'https://note.com/example/n/n123';
  const citation = `[note（ノート）](${articleUrl}?utm_source=chatgpt.com)`;
  const original = `${table}\n\n${badge}\n<https://example.org/p?utm_source=chatgpt.com&keep=1>\n\n本文${citation}${citation}[cite: 1]。`;
  const link = '<p><a href="https://example.org/p?keep=1">https://example.org/p?keep=1</a></p>';
  const settingsListeners = [];
  let settings = {};
  let clipboard;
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
    storage: { local: { get: async () => ({ settings }) }, onChanged: { addListener(handler) { settingsListeners.push(handler); } } },
    runtime: { async sendMessage(message) {
      if (message.type === 'save-copy-table-format') {
        const previous = settings;
        settings = { ...settings, copyTableFormat: message.copyTableFormat };
        for (const listener of settingsListeners) listener({ settings: { oldValue: previous, newValue: settings } }, 'local');
        return { ok: true };
      }
      return {};
    } },
  };

  async function openConverter(id) {
    const elements = new Map();
    const document = {
      getElementById(id) {
        if (!elements.has(id)) {
          const handlers = new Map();
          elements.set(id, {
            value: '', disabled: id === 'copyTableFormat', handlers,
            addEventListener(type, handler) { handlers.set(type, handler); },
            replaceChildren(...nodes) { this.html = nodes.join(''); },
          });
        }
        return elements.get(id);
      },
    };
    globalThis.document = document;
    await import(`../dist/edge/converter.js?tab=${id}`);
    await setImmediate();
    elements.get('source').value = original;
    await elements.get('copy').handlers.get('click')();
    return { document, elements };
  }

  const first = await openConverter(1);
  const second = await openConverter(2);
  const codePreview = `<pre><code>${table}</code></pre>${link}<p>本文。</p><p>${articleUrl}</p>`;
  assert.equal(first.elements.get('preview').html, codePreview);
  assert.equal(second.elements.get('preview').html, codePreview);

  globalThis.document = first.document;
  const format = first.elements.get('copyTableFormat');
  assert.equal(format.value, 'code-block');
  format.value = 'html-table';
  const saved = format.handlers.get('change')();
  assert.match(first.elements.get('preview').html, /<table>/);
  await first.elements.get('copy').handlers.get('click')();
  assert.equal(await clipboard['text/html'].text(), first.elements.get('preview').html);
  assert.equal(await clipboard['text/plain'].text(), `${table}\n\nhttps://example.org/p?keep=1\n\n本文。\n${articleUrl}`);
  await saved;
  await setImmediate();

  assert.equal(first.elements.get('source').value, original);
  assert.equal(settings.copyTableFormat, 'html-table');
  assert.equal(second.elements.get('copyTableFormat').value, 'code-block');
  assert.equal(second.elements.get('preview').html, codePreview);
  globalThis.document = second.document;
  await second.elements.get('copy').handlers.get('click')();
  assert.equal(await clipboard['text/html'].text(), codePreview);

  const next = await openConverter(3);
  assert.equal(next.elements.get('copyTableFormat').value, 'html-table');
  assert.match(next.elements.get('preview').html, /<table>/);
});
