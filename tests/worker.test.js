// SPDX-License-Identifier: GPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate, setTimeout } from 'node:timers/promises';

const extensionId = 'test-copypastenote';
const base = `chrome-extension://${extensionId}/`;
const options = { id: extensionId, frameId: 0, url: `${base}options.html`, tab: { id: 1, windowId: 1 } };
const converter = { id: extensionId, frameId: 0, url: `${base}converter.html`, tab: { id: 2, windowId: 1 } };
const source = { id: extensionId, frameId: 0, documentId: 'copy-document', url: 'https://chatgpt.com/c/trial', tab: { id: 3, windowId: 1 } };
const origins = new Set(['https://note.com/*', 'https://editor.note.com/*', 'https://chatgpt.com/*']);
const tabs = new Map([[2, { id: 2, windowId: 1, url: converter.url }], [3, { id: 3, windowId: 1, url: source.url, active: true }]]);
const inserts = [];
const created = [];
const targeted = [];
let registration;
let copiedAnswer = null;
let noteReady = true;
let noteDocumentId = 'new-note';

function event() {
  const listeners = [];
  return { addListener(listener) { listeners.push(listener); }, emit(...args) { return listeners.map((listener) => listener(...args)); } };
}

function storage() {
  const data = {};
  return {
    get: async (keys) => Object.fromEntries([keys].flat().map((key) => [key, structuredClone(data[key])])),
    set: async (values) => Object.assign(data, structuredClone(values)),
    remove: async (key) => { delete data[key]; },
  };
}

const chrome = globalThis.chrome = {
  storage: { local: storage(), session: storage() },
  permissions: { contains: async ({ origins: requested }) => requested.every((origin) => origins.has(origin)),
    remove: async () => true, onAdded: event(), onRemoved: event() },
  alarms: { create: async () => {}, clear: async () => {}, onAlarm: event() },
  action: { setBadgeText: async () => {}, setTitle: async () => {}, onClicked: event() },
  runtime: { id: extensionId, getURL: (path) => `${base}${path}`, onMessage: event(), onInstalled: event(), onStartup: event() },
  tabs: {
    create: async (properties) => {
      const tab = { id: 10 + created.length, ...properties };
      tabs.set(tab.id, tab);
      created.push(tab);
      return tab;
    },
    get: async (id) => tabs.get(id),
    query: async () => [...tabs.values()],
    update: async (id, changes) => Object.assign(tabs.get(id), changes),
    sendMessage: async (id, msg) => { targeted.push([id, msg.type]); },
    onUpdated: event(), onRemoved: event(),
  },
  scripting: {
    getRegisteredContentScripts: async () => registration ?? [],
    unregisterContentScripts: async () => { registration = undefined; },
    registerContentScripts: async (scripts) => { registration = scripts; },
    executeScript: async ({ target, files, func, args, world }) => {
      if (files) targeted.push([target.tabId, files[0]]);
      if (func?.name === 'chatBridge') return [{ result: args[0] === 'claim' ? copiedAnswer : true }];
      if (func?.name === 'noteBody') {
        if (args.length === 1) return [{ result: noteReady ? 'ready' : 'waiting', documentId: noteDocumentId }];
        inserts.push({ target, args, world });
        return [{ result: 'completed' }];
      }
      return [];
    },
  },
};

await import('../dist/edge/worker.js');
const send = (type, sender, payload = {}) => new Promise((resolve) => {
  assert.deepEqual(chrome.runtime.onMessage.emit({ type, ...payload }, sender, resolve), [true]);
});
const state = async () => (await chrome.storage.session.get('transfer')).transfer;
const editUrl = 'https://editor.note.com/notes/n1234/edit/';
const navigate = (tab, url) => {
  tab.url = url;
  chrome.tabs.onUpdated.emit(tab.id, { url });
};
const settings = { monitorEnabled: true, targetUrls: [source.url], requireShift: true, minLengthEnabled: false };

test('runs manual note transfer from the converter using one document-bound paste with no monitor enabled', async () => {
  await send('converter-ready', converter);
  assert.equal((await send('manual-transfer', converter, { original: '## テスト\n\n**本文**' })).ok, true);
  const note = tabs.get((await state()).noteTab);
  assert.equal(note.url, 'https://note.com/notes/new');
  navigate(note, editUrl);
  for (let index = 0; await state() && index < 12; index++) await setTimeout(85);
  assert.equal(await state(), undefined);
  assert.deepEqual(inserts, [{ target: { tabId: note.id, documentIds: ['new-note'] }, args: [editUrl, '<h2>テスト</h2><p><strong>本文</strong></p>', 'テスト\n\n本文'], world: 'ISOLATED' }]);
});

test('observes Shift and exact paths and cancels a waiting automatic transfer when monitoring stops', async () => {
  assert.equal((await send('save-settings', options, { settings })).ok, true);
  assert.ok(registration[0].matches.includes(source.url));
  assert.equal((await send('watch-ready', source)).ok, true);
  assert.ok(targeted.some(([tab, file]) => tab === source.tab.id && file === 'watch.js'));
  const normal = { kind: 'copy', timestamp: 1, shift: false, original: 'コピー試験' };
  await send('copy-observed', source, normal);
  await send('copy-observed', { ...source, url: 'https://chatgpt.com/c/other' }, { ...normal, shift: true });
  assert.equal(await state(), undefined);
  assert.equal((await send('copy-observed', source, { ...normal, shift: true, timestamp: 2 })).ok, true);
  const original = (await state()).original;
  await send('copy-observed', source, { ...normal, shift: true, timestamp: 2, original: '遅延した候補' });
  assert.equal((await state()).original, original);
  const note = tabs.get((await state()).noteTab);
  await send('save-settings', options, { settings: { ...settings, monitorEnabled: false } });
  navigate(note, editUrl);
  assert.equal(await state(), undefined);
  assert.equal(registration, undefined);
  assert.ok(targeted.some(([tab, type]) => tab === source.tab.id && type === 'stop-watch'));
  assert.equal(inserts.length, 1);
});

test('accepts successful answers through the main-world claim and hands off on a login redirect', async () => {
  await send('save-settings', options, { settings });
  const observed = { kind: 'answer', shift: true, timestamp: 5 };
  await send('copy-observed', source, observed);
  assert.equal(await state(), undefined);
  copiedAnswer = '## 新しい回答';
  await send('copy-observed', source, { ...observed, timestamp: 6 });
  const note = tabs.get((await state()).noteTab);
  navigate(note, 'https://note.com/login?redirectPath=%2Fnotes%2Fnew');
  const reply = await send('converter-ready', converter);
  assert.match(reply.reason, /ログイン/);
  assert.equal(reply.original, copiedAnswer);
  assert.equal((await state()).original, copiedAnswer);
  assert.equal(await send('converter-received', converter, { id: reply.id }), true);
  assert.equal(await state(), undefined);
});

test('changing only conversion settings keeps the copy watcher registered', async () => {
  await send('save-settings', options, { settings });
  const registered = registration;
  assert.ok(registered?.length);
  const [formatSaved, optionsSaved] = await Promise.all([
    send('save-copy-table-format', converter, { copyTableFormat: 'html-table' }),
    send('save-settings', options, { settings: { ...settings, showCreateNoteButton: false, copyTableFormat: 'code-block' } }),
  ]);
  assert.equal(formatSaved.ok, true);
  assert.equal(optionsSaved.ok, true);
  assert.equal(registration, registered);
  assert.equal((await chrome.storage.local.get('settings')).settings.showCreateNoteButton, false);
  assert.equal((await chrome.storage.local.get('settings')).settings.copyTableFormat, 'html-table');
});

test('waits for the header on the first editor document and rejects a replacement', async () => {
  const initialCount = inserts.length;
  noteReady = false;
  try {
    await send('manual-transfer', converter, { original: 'ヘッダー待ちの試験文' });
    const note = tabs.get((await state()).noteTab);
    note.pendingUrl = editUrl;
    navigate(note, editUrl);
    for (let index = 0; !(await state()).editorDocumentId && index < 15; index++) await setTimeout(60);
    assert.equal((await state()).editorDocumentId, 'new-note');
    assert.equal(inserts.length, initialCount);
    noteReady = true;
    for (let index = 0; await state() && index < 15; index++) await setTimeout(60);
    assert.equal(await state(), undefined);
    assert.equal(inserts.length, initialCount + 1);

    noteReady = false;
    await send('manual-transfer', converter, { original: '同じURLでの再読み込みの試験文' });
    navigate(tabs.get((await state()).noteTab), editUrl);
    for (let index = 0; !(await state()).editorDocumentId && index < 15; index++) await setTimeout(60);
    assert.equal((await state()).editorDocumentId, 'new-note');
    noteDocumentId = 'replacement-note';
    noteReady = true;
    for (let index = 0; (await state()).state !== 'handoff' && index < 15; index++) await setTimeout(60);
    const reply = await send('converter-ready', converter);
    assert.match(reply.reason, /再読み込み/);
    assert.equal(reply.original, '同じURLでの再読み込みの試験文');
    assert.equal(inserts.length, initialCount + 1);
    await send('converter-received', converter, { id: reply.id });
  } finally {
    noteReady = true;
    noteDocumentId = 'new-note';
  }
});

test('uses the page execution world for the Firefox clipboard event in the verified document', async () => {
  chrome.runtime.getBrowserInfo = async () => ({ name: 'Firefox' });
  try {
    await send('manual-transfer', converter, { original: '**Firefox**' });
    const note = tabs.get((await state()).noteTab);
    navigate(note, editUrl);
    for (let index = 0; await state() && index < 12; index++) await setTimeout(85);
    assert.equal(await state(), undefined);
    assert.deepEqual(inserts.at(-1), { target: { tabId: note.id, documentIds: ['new-note'] },
      args: [editUrl, '<p><strong>Firefox</strong></p>', 'Firefox', true], world: 'MAIN' });
  } finally {
    delete chrome.runtime.getBrowserInfo;
  }
});

test('keeps code-block tables and cleans links and citation badges in both note transfer paths', async () => {
  const table = '| Name | Value |\n| --- | --- |\n| A | 1 |';
  const badge = '[image](https://www.google.com/s2/favicons?domain=bookwalker.jp&sz=32)\n\n電子書籍ストア | BOOK☆WALKER+2';
  const articleUrl = 'https://note.com/example/n/n123';
  const citation = `[note（ノート）](${articleUrl}?utm_source=chatgpt.com)`;
  const original = `${table}\n\n${badge}\n[資料](https://example.org/p?utm_source=chatgpt.com&keep=1#part)\n\n本文${citation}${citation}[cite: 1]。`;
  const html = `<pre><code>${table}</code></pre><p><a href="https://example.org/p?keep=1#part">資料</a></p><p>本文。</p><p>${articleUrl}</p>`;
  const plain = `${table}\n\n資料\n\n本文。\n${articleUrl}`;
  await send('save-settings', options, { settings });
  assert.equal((await send('save-copy-table-format', converter, { copyTableFormat: 'html-table' })).ok, true);
  const before = inserts.length;

  await send('manual-transfer', converter, { original });
  navigate(tabs.get((await state()).noteTab), editUrl);
  for (let index = 0; await state() && index < 12; index++) await setTimeout(85);
  assert.equal(await state(), undefined);

  await send('copy-observed', source, { kind: 'copy', timestamp: 100, shift: true, original });
  navigate(tabs.get((await state()).noteTab), editUrl);
  for (let index = 0; await state() && index < 12; index++) await setTimeout(85);
  assert.equal(await state(), undefined);

  assert.deepEqual(inserts.slice(before).map(({ args }) => args.slice(1)), [[html, plain], [html, plain]]);
});

test('opens the converter to the right of the clicked tab and focuses it on the next click', async () => {
  const before = created.length;
  chrome.action.onClicked.emit({ id: 101, windowId: 2, index: 3 });
  await setImmediate();
  assert.equal(created.length, before + 1);
  const opened = created[before];
  assert.equal(opened.url, converter.url);
  assert.equal(opened.windowId, 2);
  assert.equal(opened.index, 4);

  chrome.action.onClicked.emit({ id: 102, windowId: 2, index: 0 });
  await setImmediate();
  assert.equal(created.length, before + 1);
  assert.equal(opened.active, true);
});
