// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { mockI18n } from './i18n-fixture.js';

let settings = { copyTableFormat: 'code-block', destinations: [] };
const listeners = [];
let clipboard;
let write;
let plainText;
let confirmFallback = false;
let failTab = false;
const tabs = [];
const messages = [];
const link = { removeAttribute(name) { assert.equal(name, 'href'); } };

function element() {
  const handlers = {};
  return {
    handlers, value: '', children: [], html: '', style: {},
    addEventListener(type, callback) { handlers[type] = callback; },
    focus() {},
    replaceChildren(...nodes) { this.children = nodes; this.html = nodes.join(''); },
  };
}

function settingsChanged(next) {
  const previous = settings;
  settings = next;
  for (const listener of listeners) listener({ settings: { oldValue: previous, newValue: next } }, 'local');
}

globalThis.DOMParser = class {
  parseFromString(html) { return { body: { childNodes: [html], querySelectorAll: () => [link] } }; }
};
globalThis.ClipboardItem = class {
  constructor(formats) { this.formats = formats; }
};
globalThis.window = { confirm() { return confirmFallback; } };
Object.defineProperty(globalThis.navigator, 'clipboard', {
  configurable: true,
  value: {
    async write([item]) { clipboard = item.formats; await write?.(); },
    async writeText(text) { plainText = text; },
  },
});
globalThis.chrome = {
  i18n: mockI18n(),
  storage: { onChanged: { addListener(callback) { listeners.push(callback); } } },
  runtime: { async sendMessage(message) {
    messages.push(message);
    if (message.type === 'get-settings') return { settings: structuredClone(settings) };
    if (message.type === 'save-copy-table-format') {
      settingsChanged({ ...settings, copyTableFormat: message.copyTableFormat });
      return { ok: true };
    }
  } },
  tabs: { async create(properties) {
    if (failTab) throw new Error('tab rejected');
    tabs.push(properties);
  } },
};

async function openConverter(id) {
  const elements = new Map();
  const document = {
    documentElement: {},
    querySelectorAll: () => [],
    createElement: element,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { ...element(), disabled: id === 'copyTableFormat' || id === 'copy' });
      return elements.get(id);
    },
  };
  globalThis.document = document;
  await import(`../dist/edge/converter.js?tab=${id}`);
  await setImmediate();
  return { document, elements };
}

const table = '| 項目 | 内容 |\n| --- | --- |\n| テスト | **太字** |';
const source = `${table}\n\n本文[cite_start][cite: 1]。`;
const note = { id: 'note', title: 'noteで記事作成', url: 'https://note.com/notes/new', tableFormat: 'code-block', visible: true };
const other = { id: 'other', title: '<別の投稿先>', url: 'https://example.org/new?mode=article#body', tableFormat: 'html-table', visible: true };
const hidden = { ...note, id: 'hidden', visible: false };

async function copyFrom(tab) {
  globalThis.document = tab.document;
  tab.elements.get('source').value = source;
  await tab.elements.get('copy').handlers.click();
}

test('updates copy and preview immediately, keeps other open tabs independent, and remembers the choice', async () => {
  const first = await openConverter(1);
  const second = await openConverter(2);
  await copyFrom(first);
  await copyFrom(second);
  const codePreview = second.elements.get('preview').html;
  assert.match(codePreview, /^<pre><code>/);
  assert.match(codePreview, /<p>本文。<\/p>/);
  globalThis.document = first.document;
  const format = first.elements.get('copyTableFormat');
  format.value = 'html-table';
  const save = format.handlers.change();
  assert.match(first.elements.get('preview').html, /<table>/);
  await save;
  await setImmediate();
  assert.equal(second.elements.get('copyTableFormat').value, 'code-block');
  assert.equal(second.elements.get('preview').html, codePreview);

  const next = await openConverter(3);
  assert.equal(next.elements.get('copyTableFormat').value, 'html-table');
  await copyFrom(next);
  assert.match(await clipboard['text/html'].text(), /<table>/);
  assert.equal(await clipboard['text/plain'].text(), `${table}\n\n本文。`);
});

test('uses each visible destination format and URL after rich clipboard success, independently of preview', async () => {
  settingsChanged({ copyTableFormat: 'code-block', destinations: [{ ...other, color: '#008000' }, hidden, note] });
  const tab = await openConverter(4);
  const { elements } = tab;
  await copyFrom(tab);
  const codePreview = elements.get('preview').html;
  const buttons = elements.get('destinations').children;
  assert.deepEqual(buttons.map(({ textContent }) => textContent), ['<別の投稿先>', 'noteで記事作成']);
  assert.deepEqual(buttons[0].style, { backgroundColor: '#008000', borderColor: '#008000', color: 'white' });
  assert.deepEqual(buttons[1].style, {});
  assert.notEqual(buttons[1].className, 'primary');

  let finishWrite;
  write = () => new Promise((resolve) => { finishWrite = resolve; });
  const launch = buttons[0].handlers.click();
  assert.deepEqual(tabs, []);
  assert.equal(buttons[0].disabled, true);
  await buttons[1].handlers.click();
  await elements.get('copy').handlers.click();
  elements.get('source').value += '\n\n後から編集';
  assert.match(await clipboard['text/html'].text(), /<table>/);
  assert.doesNotMatch(await clipboard['text/plain'].text(), /後から編集/);
  finishWrite();
  await launch;
  assert.deepEqual(tabs, [{ url: other.url, active: true }]);
  assert.equal(elements.get('preview').html, codePreview);
  assert.equal(elements.get('copyTableFormat').value, 'code-block');
  assert.equal(elements.get('source').value, source + '\n\n後から編集');

  write = undefined;
  elements.get('copyTableFormat').value = 'html-table';
  await elements.get('copyTableFormat').handlers.change();
  await elements.get('destinations').children[1].handlers.click();
  assert.match(await clipboard['text/html'].text(), /^<pre><code>/);
  assert.match(elements.get('preview').html, /<table>/);
  assert.deepEqual(tabs.at(-1), { url: note.url, active: true });
  assert.ok(messages.every((message) => !Object.hasOwn(message, 'original') && !Object.hasOwn(message, 'html')));
});

test('leaves the destination unopened on copy failure and reports an opening failure separately', async () => {
  settingsChanged({ copyTableFormat: 'html-table', destinations: [note] });
  const tab = await openConverter(5);
  await copyFrom(tab);
  const { elements } = tab;
  const before = tabs.length;
  const button = elements.get('destinations').children[0];
  confirmFallback = true;
  write = async () => { throw new Error('clipboard blocked'); };
  await button.handlers.click();
  assert.equal(tabs.length, before);
  assert.equal(plainText, undefined);
  assert.match(elements.get('status').textContent, /コピーできませんでした/);
  await elements.get('copy').handlers.click();
  assert.match(plainText, /本文。/);

  write = undefined;
  failTab = true;
  await button.handlers.click();
  assert.equal(tabs.length, before);
  assert.match(elements.get('status').textContent, /コピー済み.*開けませんでした/);
  failTab = false;
});

test('rejects a stale unsafe URL and updates open tabs when settings change', async () => {
  settingsChanged({ copyTableFormat: 'code-block', destinations: [{ ...note, url: 'javascript:alert(1)' }] });
  const tab = await openConverter(6);
  await copyFrom(tab);
  const before = clipboard;
  const count = tabs.length;
  await tab.elements.get('destinations').children[0].handlers.click();
  assert.equal(tabs.length, count);
  assert.equal(clipboard, before);
  assert.match(tab.elements.get('status').textContent, /URL/);
  settingsChanged({ copyTableFormat: 'code-block', destinations: [{ ...note, color: '#ffff00' }] });
  await setImmediate();
  assert.deepEqual(tab.elements.get('destinations').children[0].style, {
    backgroundColor: '#ffff00', borderColor: '#ffff00', color: 'black',
  });
  settingsChanged({ copyTableFormat: 'code-block', destinations: [note] });
  await setImmediate();
  assert.deepEqual(tab.elements.get('destinations').children[0].style, {});
  settingsChanged({ copyTableFormat: 'html-table', destinations: [] });
  await setImmediate();
  assert.deepEqual(tab.elements.get('destinations').children, []);
  assert.equal(tab.elements.get('copyTableFormat').value, 'code-block');
});

test('localizes conversion warnings and counts without changing the copied text', async () => {
  globalThis.chrome.i18n = mockI18n('fr');
  const tab = await openConverter(7);
  const original = '**日本語**\n\n<div>本文</div>';
  tab.elements.get('source').value = original;
  await tab.elements.get('copy').handlers.click();
  assert.equal(tab.document.documentElement.lang, 'fr');
  assert.equal(tab.elements.get('count').textContent, `Caractères : ${original.length}`);
  assert.equal(tab.elements.get('warnings').textContent, 'Le code HTML brut est affiché sous forme de texte.');
  assert.equal(tab.elements.get('status').textContent, 'Texte enrichi copié.');
  assert.match(await clipboard['text/html'].text(), /<strong>日本語<\/strong>/);
  assert.equal(await clipboard['text/plain'].text(), '日本語\n\n<div>本文</div>');
});
