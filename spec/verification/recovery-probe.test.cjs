'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

const extensionId = 'p08-test';
const extensionUrl = (path) => `chrome-extension://${extensionId}/${path}`;
const articleUrl = 'https://note.com/notes/new';
const loginUrl = 'https://note.com/login?redirectPath=%2Fnotes%2Fnew';
const editorUrl = 'https://editor.note.com/notes/nabc012/edit/';
const sourceKey = 'p08-transfer';
const dashboard = { id: extensionId, url: extensionUrl('recovery-probe.html'), tab: { id: 1, windowId: 2 }, frameId: 0 };

function event() {
  const listeners = [];
  return {
    addListener(listener) { listeners.push(listener); },
    emit(...args) { return listeners.map((listener) => listener(...args)); },
  };
}

function load(context, file) {
  runInContext(readFileSync(join(__dirname, file), 'utf8'), context, { filename: file });
}

function harness() {
  const settings = { hasPermission: true, failRecoveryCreation: false, redirectDuringCreation: false };
  const opened = [];
  const data = {};
  const alarms = new Map();
  const tabs = new Map();
  let now = 1000;
  const chrome = {
    runtime: { id: extensionId, getURL: extensionUrl, onMessage: event() },
    permissions: { contains: async () => settings.hasPermission },
    alarms: {
      create: async (name, details) => alarms.set(name, details),
      clear: async (name) => alarms.delete(name),
      onAlarm: event(),
    },
    storage: { session: {
      get: async (key) => ({ [key]: structuredClone(data[key]) }),
      set: async (values) => Object.assign(data, structuredClone(values)),
      remove: async (key) => { delete data[key]; },
    } },
    tabs: {
      onUpdated: event(), onRemoved: event(),
      create: async ({ url, windowId }) => {
        if (url.startsWith(extensionUrl('recovery-window')) && settings.failRecoveryCreation) throw Error('tab creation failed');
        const tab = { id: opened.length + 10, url, windowId };
        opened.push(tab);
        tabs.set(tab.id, tab);
        if (url === articleUrl && settings.redirectDuringCreation) navigate(tab.id, loginUrl);
        return { ...tab };
      },
      get: async (id) => {
        if (!tabs.has(id)) throw Error('tab closed');
        return { ...tabs.get(id) };
      },
      update: async (id, changes) => Object.assign(tabs.get(id), changes),
    },
  };

  function navigate(tabId, url) {
    if (tabs.has(tabId)) tabs.set(tabId, { ...tabs.get(tabId), url });
    chrome.tabs.onUpdated.emit(tabId, { url });
  }

  const context = createContext({ chrome, URL, Date: { now: () => now }, crypto: { randomUUID } });
  load(context, 'recovery-probe-common.js');
  load(context, 'recovery-probe-worker.js');

  return {
    settings, opened, navigate,
    transfer: () => data[sourceKey],
    send: (p08, args, sender = dashboard) => new Promise((resolve) => {
      assert.deepEqual(chrome.runtime.onMessage.emit({ p08, ...args }, sender, resolve), [true]);
    }),
    closeTab: (id) => {
      tabs.delete(id);
      chrome.tabs.onRemoved.emit(id);
    },
    expire: (when) => {
      now = when;
      for (const [name, alarm] of alarms) {
        if (alarm.when <= now) chrome.alarms.onAlarm.emit({ name });
      }
    },
    sample: (mode) => context.recoveryProbe.sample(mode).original,
  };
}

function converterSender(tab) {
  return { id: extensionId, url: tab.url, tab, frameId: 0 };
}

test('observes only the transfer tab and opens one converter for duplicate redirects', async () => {
  const probe = harness();
  const { id } = await probe.send('start', { mode: 'login' });
  const [note] = probe.opened;
  assert.equal(note.url, articleUrl);
  assert.equal(note.windowId, dashboard.tab.windowId);
  probe.navigate(1000, loginUrl);
  probe.navigate(note.id, 'https://example.com/login?redirectPath=%2Fnotes%2Fnew');
  probe.navigate(note.id, 'https://note.com/login?redirectPath=%2Fnotes%2Fnew&redirectPath=%2Fother');
  probe.navigate(note.id, 'https://note.com/login?redirectPath=%2Fother');
  assert.equal((await probe.send('status')).canRetry, false);
  assert.equal(probe.opened.length, 1);

  probe.navigate(note.id, loginUrl);
  probe.navigate(note.id, loginUrl);
  probe.navigate(note.id, editorUrl);
  assert.equal((await probe.send('status')).canRetry, true);
  assert.equal(probe.opened.length, 2);
  const converter = probe.opened[1];
  assert.equal(converter.url, extensionUrl(`recovery-window.html?id=${id}`));
  assert.equal((await probe.send('read', { id }, converterSender(converter))).reason, '未ログイン');

  probe.navigate(note.id, editorUrl);
  await probe.send('status');
  assert.equal(probe.transfer().status, 'failed');
  assert.equal(probe.opened.length, 2);
});

test('handles a redirect queued before tab creation returns', async () => {
  const probe = harness();
  probe.settings.redirectDuringCreation = true;
  await probe.send('start', { mode: 'login' });
  assert.equal((await probe.send('status')).canRetry, true);
  assert.equal(probe.opened.length, 2);
});

test('requires note permission and completes the logged-in path without recovery', async () => {
  const probe = harness();
  probe.settings.hasPermission = false;
  assert.ok((await probe.send('start', { mode: 'login' })).error);
  assert.equal(probe.opened.length, 0);
  assert.equal(probe.transfer(), undefined);

  probe.settings.hasPermission = true;
  await probe.send('start', { mode: 'login' });
  probe.navigate(probe.opened[0].id, editorUrl);
  await probe.send('status');
  assert.equal(probe.opened.length, 1);
  assert.equal(probe.transfer(), undefined);
});

test('retains the original until the matching converter reads and acknowledges it', async () => {
  const probe = harness();
  const { id } = await probe.send('start', { mode: 'missing' });
  const [note] = probe.opened;
  probe.navigate(note.id, editorUrl);
  const popup = { id: extensionId, url: extensionUrl('note-probe.html') };
  assert.equal((await probe.send('missing-editor', { tabId: note.id, url: editorUrl, missing: true }, popup)).opened, true);
  const converter = converterSender(probe.opened[1]);
  assert.ok((await probe.send('received', { id }, converter)).error);
  assert.equal((await probe.send('read', { id }, converter)).original, probe.sample('missing'));
  assert.ok((await probe.send('received', { id }, { ...converter, tab: { id: 999 } })).error);
  assert.equal(probe.transfer().original, probe.sample('missing'));
  assert.ok((await probe.send('start', { mode: 'login' })).error);
  assert.equal((await probe.send('received', { id }, converter)).removed, true);
  assert.equal(probe.transfer(), undefined);
  assert.ok((await probe.send('read', { id }, converter)).error);
});

test('retains an unacknowledged transfer for retry and discards it at its deadline', async () => {
  const probe = harness();
  const { id } = await probe.send('start', { mode: 'login' });
  probe.settings.failRecoveryCreation = true;
  probe.navigate(probe.opened[0].id, loginUrl);
  assert.equal((await probe.send('status')).canRetry, true);
  assert.equal(probe.transfer().original, probe.sample('login'));

  probe.settings.failRecoveryCreation = false;
  assert.equal((await probe.send('retry-recovery')).opened, true);
  const closed = converterSender(probe.opened[1]);
  assert.equal((await probe.send('read', { id }, closed)).original, probe.sample('login'));
  probe.closeTab(closed.tab.id);
  assert.equal((await probe.send('retry-recovery')).opened, true);
  assert.ok((await probe.send('received', { id }, closed)).error);
  const replacement = converterSender(probe.opened[2]);
  assert.equal((await probe.send('read', { id }, replacement)).original, probe.sample('login'));
  const { expiresAt } = probe.transfer();
  probe.expire(expiresAt);
  // This request waits for the queued alarm without triggering lazy expiry itself.
  assert.ok((await probe.send('status', {}, { ...dashboard, frameId: 1 })).error);
  assert.equal(probe.transfer(), undefined);
  assert.equal((await probe.send('status')).canRetry, false);
  assert.ok((await probe.send('read', { id }, replacement)).error);
});

test('the converter acknowledges after displaying the original and keeps copy enabled if acknowledgement fails', async () => {
  const states = new Map(['recovery-state', 'recovery-source', 'recovery-copy', 'recovery-copy-state']
    .map((id) => [id, { textContent: '', addEventListener() {} }]));
  states.get('recovery-copy').disabled = true;
  const messages = [];
  let reportFailedReceipt;
  const receipt = new Promise((resolve) => { reportFailedReceipt = resolve; });
  const context = createContext({
    URL, location: { href: extensionUrl('recovery-window.html?id=test-id') },
    document: { getElementById: (id) => states.get(id) },
    chrome: { runtime: { sendMessage: async ({ p08 }) => {
      messages.push(p08);
      const { original } = context.recoveryProbe.sample('login');
      if (p08 === 'read') return { original, mode: 'login', reason: '未ログイン' };
      assert.equal(states.get('recovery-source').value, original);
      assert.equal(states.get('recovery-copy').disabled, false);
      reportFailedReceipt();
      throw Error('worker unavailable');
    } } },
  });
  load(context, 'recovery-probe-common.js');
  load(context, 'recovery-window.js');
  await receipt;
  await new Promise(setImmediate);
  assert.deepEqual(messages, ['read', 'received']);
  assert.equal(states.get('recovery-copy').disabled, false);
  assert.match(states.get('recovery-state').textContent, /一時領域からの破棄を確認できませんでした/);
});
