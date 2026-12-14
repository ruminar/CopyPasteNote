// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { mockI18n } from './i18n-fixture.js';

const id = 'copypastenote-test';
const base = `chrome-extension://${id}/`;
const converter = { id, url: base + 'converter.html', frameId: 0, tab: { id: 2 } };
const options = { ...converter, url: base + 'options.html' };
let stored;
let session = {};
let saves = 0;
let onMessage;
let onClick;
let onRemoved;
let contexts = [];
const created = [];
const focused = [];
const tabs = new Map();

globalThis.chrome = {
  i18n: mockI18n(),
  runtime: {
    id,
    getURL: (path) => base + path,
    getContexts: async (filter) => {
      assert.deepEqual(filter.documentUrls, [converter.url]);
      assert.deepEqual(filter.frameIds, [0]);
      assert.deepEqual(filter.windowIds, [3]);
      return contexts;
    },
    onMessage: { addListener: (callback) => { onMessage = callback; } },
  },
  action: { onClicked: { addListener: (callback) => { onClick = callback; } } },
  tabs: {
    async create(properties) {
      created.push(properties);
      const tab = { id: 20 + created.length, windowId: properties.windowId, status: 'loading' };
      tabs.set(tab.id, tab);
      return tab;
    },
    get: async (id) => tabs.get(id),
    async update(id, properties) {
      assert.deepEqual(properties, { active: true });
      focused.push(id);
      return tabs.get(id);
    },
    onRemoved: { addListener: (callback) => { onRemoved = callback; } },
  },
  storage: {
    local: {
      get: async () => ({ settings: structuredClone(stored) }),
      async set({ settings }) {
        stored = structuredClone(settings);
        saves++;
      },
    },
    session: {
      get: async () => structuredClone(session),
      async remove(keys) { for (const key of keys) delete session[key]; },
    },
  },
};

await import('../dist/edge/worker.js');
const { readSettings, destinationUrl, validateDestinations, validSource, maxSourceLength } = await import('../dist/edge/settings.js');
const defaults = (await readSettings()).settings;

function send(type, sender, data = {}) {
  return new Promise((resolve) => {
    if (onMessage({ type, ...data }, sender, resolve) === false) resolve(null);
  });
}

test('uses the initial locale for saved destination titles and migrates 0.1.0 just once', async () => {
  const fresh = await send('get-settings', converter);
  assert.deepEqual(fresh.settings, defaults);
  assert.deepEqual(fresh.settings.destinations.map(({ color }) => color), ['#008000', '#2563eb']);
  assert.deepEqual(fresh.settings.destinations.map(({ displayOrder }) => displayOrder), ['10', '20']);
  assert.deepEqual(stored.destinations.map(({ title }) => title), ['noteで記事作成', 'Civitaiで記事作成']);
  assert.equal(saves, 1);
  globalThis.chrome.i18n = mockI18n('de');
  assert.deepEqual((await send('get-settings', converter)).settings, fresh.settings);
  assert.equal(saves, 1);
  globalThis.chrome.i18n = mockI18n('fr');
  session = { transfer: { original: '旧原文' }, transferNotice: '旧通知', watcherTabs: [2], 'converter:3': 4, unrelated: 9 };
  stored = { schemaVersion: 1, copyTableFormat: 'html-table', showCreateNoteButton: false, monitorEnabled: true,
    targetUrls: ['https://example.org/'], minLength: 100, requireShift: true, previewBeforeTransfer: true };
  const migrated = await send('get-settings', options);
  assert.equal(migrated.settings.copyTableFormat, 'html-table');
  assert.deepEqual(migrated.settings.destinations.map(({ title }) => title), ['Créer un article sur note', 'Créer un article sur Civitai']);
  assert.deepEqual(migrated.settings.destinations.map(({ visible }) => visible), [false, false]);
  assert.deepEqual(Object.keys(stored).sort(), ['copyTableFormat', 'destinations', 'schemaVersion']);
  assert.deepEqual(session, { unrelated: 9 });
  assert.equal(saves, 2);
  globalThis.chrome.i18n = mockI18n();
  assert.deepEqual((await send('get-settings', converter)).settings, stored);
  assert.equal(saves, 2);
});

test('migrates existing destinations in their saved order once', async () => {
  const destinations = [defaults.destinations[1], defaults.destinations[0],
    { ...defaults.destinations[0], id: 'another', title: '別の投稿先' }];
  const oldDestinations = destinations.map(({ displayOrder, ...destination }) => destination);
  stored = { schemaVersion: 2, copyTableFormat: 'html-table', destinations: oldDestinations };
  session = { transferNotice: 'keep' };
  const previousSaves = saves;
  const expected = oldDestinations.map((destination, index) => ({ ...destination, displayOrder: String((index + 1) * 10) }));
  const loaded = await send('get-settings', options);
  assert.deepEqual(loaded.settings.destinations, expected);
  assert.deepEqual(stored.destinations, expected);
  assert.deepEqual((await send('get-settings', converter)).settings.destinations, expected);
  assert.deepEqual(session, { transferNotice: 'keep' });
  assert.equal(saves, previousSaves + 1);
});

test('sorts display order numerically and preserves values and the order of ties', async () => {
  const first = { ...defaults.destinations[0], displayOrder: '25' };
  const tied = { ...defaults.destinations[1], displayOrder: '025' };
  const atZero = { ...first, id: 'zero', displayOrder: '0' };
  const large = { ...first, id: 'large', displayOrder: '9007199254740992' };
  const larger = { ...first, id: 'larger', displayOrder: '9007199254740993' };
  assert.deepEqual(await send('save-destinations', options, {
    destinations: [larger, first, atZero, tied, large],
  }), { ok: true });
  const expected = [atZero, first, tied, large, larger];
  assert.deepEqual(stored.destinations, expected);
  assert.deepEqual((await send('get-settings', converter)).settings.destinations, expected);
  assert.deepEqual((await send('get-settings', options)).settings.destinations, expected);

  assert.match((await send('save-destinations', options, {
    destinations: [{ ...first, displayOrder: '' }],
  })).error, /表示順/);
  assert.deepEqual(stored.destinations, expected);
});

test('serializes independent settings updates and keeps an intentionally empty list', async () => {
  const uncoloredNote = { ...defaults.destinations[0], visible: false };
  delete uncoloredNote.color;
  const entries = [
    { id: 'extra', title: '新しい投稿先', url: 'https://example.org/editor?mode=new#body', tableFormat: 'html-table', visible: true, color: '#008000', displayOrder: '5' },
    uncoloredNote,
  ];
  assert.deepEqual(await Promise.all([
    send('save-copy-table-format', converter, { copyTableFormat: 'code-block' }),
    send('save-destinations', options, { destinations: entries }),
  ]), [{ ok: true }, { ok: true }]);
  assert.deepEqual(stored.destinations, entries);
  assert.deepEqual((await send('get-settings', converter)).settings.destinations, entries);
  assert.equal(stored.copyTableFormat, 'code-block');
  assert.deepEqual(await send('save-destinations', options, { destinations: [] }), { ok: true });
  assert.deepEqual((await send('get-settings', converter)).settings.destinations, []);
});

test('validates URL and row data, and rejects messages from other contexts', async () => {
  assert.equal(destinationUrl(' https://example.org/new?a=1#edit '), 'https://example.org/new?a=1#edit');
  for (const url of ['//example.org', 'https:example.org', '/new', 'chrome://settings', 'javascript:alert(1)',
    'file:///example', 'data:text/plain,hello', 'https://a:b@example.org', 'http://exa\tmple.org']) {
    assert.equal(destinationUrl(url), null, url);
  }
  const duplicate = [defaults.destinations[0], defaults.destinations[0]];
  assert.throws(() => validateDestinations(duplicate), /投稿先2/);
  assert.throws(() => validateDestinations([{ ...defaults.destinations[0], title: '' }]), /タイトル/);
  assert.throws(() => validateDestinations([{ ...defaults.destinations[0], tableFormat: 'unsupported' }]), /表形式/);
  for (const displayOrder of ['', '   ', '-1', '1.5', '1e2', 'invalid', null, undefined]) {
    assert.throws(() => validateDestinations([{ ...defaults.destinations[0], displayOrder }]), /表示順/);
  }
  for (const color of ['#080', '#008000; color: red', 'url(https://example.org/)', null]) {
    assert.throws(() => validateDestinations([{ ...defaults.destinations[0], color }]), /ボタンの色/);
  }
  assert.equal(validateDestinations([{ ...defaults.destinations[0], color: ' ' }])[0].color, undefined);
  assert.equal(await send('save-destinations', converter, { destinations: duplicate }), null);
  assert.equal(await send('save-copy-table-format', options, { copyTableFormat: 'html-table' }), null);
  assert.equal(await send('get-settings', { ...converter, url: 'https://example.org/' }), null);
  assert.match((await send('save-copy-table-format', converter, { copyTableFormat: 'unknown' })).error, /表形式/);
  assert.equal(validSource('a'.repeat(maxSourceLength)), true);
  assert.equal(validSource('a'.repeat(maxSourceLength + 1)), false);
  assert.equal(validSource('   '), false);
});

test('keeps malformed stored settings available for explicit repair without allowing invalid launch targets', async () => {
  stored = { schemaVersion: 2, copyTableFormat: 'html-table',
    destinations: [{ ...defaults.destinations[0], url: 'javascript:alert(1)' }] };
  const before = structuredClone(stored);
  const loaded = await send('get-settings', converter);
  assert.equal(loaded.invalid, true);
  assert.deepEqual(loaded.settings.destinations, []);
  assert.ok(!Object.hasOwn(loaded, 'draftDestinations'));
  assert.deepEqual((await send('get-settings', options)).draftDestinations, before.destinations);
  assert.ok((await send('save-copy-table-format', converter, { copyTableFormat: 'code-block' })).error);
  assert.deepEqual(stored, before);
  assert.deepEqual(await send('save-destinations', options, { destinations: [] }), { ok: true });
  assert.equal(stored.copyTableFormat, 'html-table');
  assert.deepEqual(stored.destinations, []);
});

test('opens the converter to the right and reuses an opening or existing converter in the same window', async () => {
  onClick({ windowId: 3, index: 2 });
  onClick({ windowId: 3, index: 2 });
  await setImmediate();
  assert.deepEqual(created, [{ url: converter.url, windowId: 3, index: 3 }]);
  assert.deepEqual(focused, [21]);
  contexts = [{ tabId: 21 }];
  onClick({ windowId: 3, index: 5 });
  await setImmediate();
  assert.deepEqual(focused, [21, 21]);
  contexts = [];
  tabs.delete(21);
  onRemoved(21, { windowId: 3 });
  onClick({ windowId: 3, index: 5 });
  await setImmediate();
  assert.equal(created.at(-1).index, 6);
  assert.equal(created.length, 2);
});
