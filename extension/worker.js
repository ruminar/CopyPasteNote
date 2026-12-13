// SPDX-License-Identifier: GPL-3.0-only
import { api, getSettings, hostPermission, matchesUrl, normalizeSettings, onlyCreateNoteButtonChanged, originsFor, passesTrigger,
  settingsKey, validSource } from './settings.js';
import { chatBridge } from './chat.js';
import { cancelInactive, converterReady, converterReceived, converterUrl, noteTabClosed, notify, observeNoteNavigation,
  openConverter, serialized, startTransfer } from './transfer.js';

const optionsUrl = api.runtime.getURL('options.html');
const registrationId = 'copy-monitor';
const watcherKey = 'watcherTabs';
const copyIds = new Map();
let monitorQueue = Promise.resolve();

function guarded(task) {
  const next = monitorQueue.then(task);
  monitorQueue = next.catch(() => {});
  return next;
}

async function stopWatcher(tabId) {
  await api.tabs.sendMessage(tabId, { type: 'stop-watch' }, { frameId: 0 }).catch(() => {});
}

async function allowed(tab, settings) {
  return settings.monitorEnabled && matchesUrl(tab?.url, settings.targetUrls) &&
    await api.permissions.contains({ origins: [hostPermission(tab.url)] });
}

async function inject(tabId, url) {
  const { settings } = await getSettings();
  if (!await allowed({ url }, settings)) return;
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (tab?.url !== url) return;
  await api.scripting.executeScript({ target: { tabId }, files: ['watch.js'] }).catch(() => {});
}

async function reconcile() {
  const { settings } = await getSettings();
  const previous = await api.scripting.getRegisteredContentScripts({ ids: [registrationId] });
  if (previous.length) await api.scripting.unregisterContentScripts({ ids: [registrationId] });
  const watched = (await api.storage.session.get(watcherKey))[watcherKey] ?? [];
  const grants = await Promise.all(originsFor(settings.targetUrls).map(async (origin) =>
    await api.permissions.contains({ origins: [origin] }) ? origin : null));
  const patterns = settings.monitorEnabled ? settings.targetUrls.filter((pattern) => grants.includes(hostPermission(pattern))) : [];
  const matches = [...new Set(patterns.flatMap((pattern) => [pattern, `${pattern}?*`]))];
  if (matches.length) await api.scripting.registerContentScripts([{ id: registrationId, matches, js: ['watch.js'],
    runAt: 'document_start', allFrames: false, persistAcrossSessions: true }]);

  const existing = await Promise.all(watched.map(async (id) => {
    const tab = await api.tabs.get(id).catch(() => null);
    if (!matchesUrl(tab?.url, patterns)) { await stopWatcher(id); return null; }
    return id;
  }));
  await api.storage.session.set({ [watcherKey]: existing.filter((id) => id !== null) });
  if (matches.length) {
    const tabs = await api.tabs.query({ url: matches });
    await Promise.all(tabs.map((tab) => inject(tab.id, tab.url)));
  }
}

async function watchedSource(sender) {
  if (sender.frameId !== 0 || !sender.tab?.id || !sender.documentId || !sender.url) return null;
  const tab = await api.tabs.get(sender.tab.id).catch(() => null);
  const { settings } = await getSettings();
  if (tab?.url !== sender.url || !await allowed(tab, settings)) return null;
  return { tab, settings };
}

async function arm(sender) {
  const context = await watchedSource(sender);
  if (!context) return {};
  const { tab } = context;
  const url = new URL(tab.url);
  if (url.origin === 'https://chatgpt.com') {
    await api.scripting.executeScript({ target: { tabId: tab.id, documentIds: [sender.documentId] }, world: 'MAIN',
      func: chatBridge, args: ['start', url.pathname] }).catch(() => {});
  }
  const watched = (await api.storage.session.get(watcherKey))[watcherKey] ?? [];
  if (!watched.includes(tab.id)) await api.storage.session.set({ [watcherKey]: [...watched, tab.id] });
  if (await watchedSource(sender)) return { ok: true };
  await stopWatcher(tab.id);
  return {};
}

async function copyObserved(message, sender) {
  if (!['answer', 'copy'].includes(message.kind) || !Number.isFinite(message.timestamp) ||
      ![true, false, null].includes(message.shift)) return {};
  const context = await watchedSource(sender);
  if (!context?.tab.active || (context.settings.requireShift && message.shift !== true)) return {};
  const { tab } = context;
  const now = Date.now();
  for (const [key, expiry] of copyIds) if (expiry <= now) copyIds.delete(key);
  const key = `${sender.documentId}:${message.kind}:${message.timestamp}`;
  if (copyIds.has(key) || copyIds.size >= 128) return {};
  copyIds.set(key, now + 5000);
  let original = message.original;
  if (message.kind === 'answer' || (message.cancelled && !validSource(original))) {
    const url = new URL(tab.url);
    if (url.origin !== 'https://chatgpt.com') return {};
    const [claim] = await api.scripting.executeScript({ target: { tabId: tab.id, documentIds: [sender.documentId] }, world: 'MAIN',
      func: chatBridge, args: ['claim', url.pathname, message.kind, message.timestamp] }).catch(() => []);
    original = claim?.result;
  }
  return serialized(async () => {
    const latest = await watchedSource(sender);
    if (!latest?.tab.active || !passesTrigger(original, message.shift, latest.settings)) return {};
    return startTransfer(original, { tabId: tab.id, url: new URL(tab.url).origin + new URL(tab.url).pathname }, tab.windowId,
      latest.settings.previewBeforeTransfer);
  });
}

async function applySettings(input) {
  const submitted = normalizeSettings(input);
  const { previous, settings } = await guarded(async () => {
    const { settings: previous } = await getSettings();
    const settings = { ...submitted, copyTableFormat: previous.copyTableFormat };
    await api.storage.local.set({ [settingsKey]: settings });
    return { previous, settings };
  });
  if (onlyCreateNoteButtonChanged(previous, settings)) return { ok: true };
  await serialized(cancelInactive);
  const unused = originsFor(previous.targetUrls).filter((origin) => !originsFor(settings.targetUrls).includes(origin));
  if (unused.length) await api.permissions.remove({ origins: unused });
  await guarded(reconcile);
  return { ok: true };
}

function saveCopyTableFormat(copyTableFormat) {
  return guarded(async () => {
    const { settings } = await getSettings();
    const next = normalizeSettings({ ...settings, copyTableFormat: copyTableFormat ?? '' });
    await api.storage.local.set({ [settingsKey]: next });
    return { ok: true };
  });
}

async function handle(message, sender) {
  if (message.type === 'watch-ready') return guarded(() => arm(sender));
  if (message.type === 'copy-observed') return copyObserved(message, sender);
  if (!sender.tab || sender.frameId !== 0) return {};
  if (message.type === 'save-settings' && sender.url === optionsUrl) return applySettings(message.settings);
  if (sender.url !== converterUrl) return {};
  switch (message.type) {
    case 'save-copy-table-format': return saveCopyTableFormat(message.copyTableFormat);
    case 'converter-ready': return serialized(() => converterReady(sender.tab));
    case 'converter-received': return serialized(() => converterReceived(message.id, sender.tab));
    case 'manual-transfer':
      if (validSource(message.original)) return serialized(() => startTransfer(message.original, null, sender.tab.windowId));
      return { error: '転送できる原文を入力してください。' };
    default: return {};
  }
}

api.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== api.runtime.id || typeof message?.type !== 'string') return false;
  handle(message, sender).then(respond, () => respond({ error: 'コピペnoteの処理を完了できませんでした。ブラウザの権限設定を確認してください。' }));
  return true;
});

function updatePermissions() {
  void serialized(cancelInactive).catch(() => {});
  void guarded(reconcile).catch(() => {});
}

api.permissions.onAdded.addListener(updatePermissions);
api.permissions.onRemoved.addListener(updatePermissions);
api.runtime.onInstalled.addListener(updatePermissions);
api.runtime.onStartup.addListener(updatePermissions);
api.action.onClicked.addListener((tab) => {
  void serialized(() => openConverter(tab.windowId, tab.index + 1)).catch(() => {});
});
api.tabs.onUpdated.addListener((tabId, changes) => {
  if (!changes.url) return;
  void serialized(() => observeNoteNavigation(tabId, changes.url)).catch(() => {});
  void guarded(async () => {
    const { settings } = await getSettings();
    if (await allowed({ url: changes.url }, settings)) await inject(tabId, changes.url);
    else await stopWatcher(tabId);
  }).catch(() => {});
});
api.tabs.onRemoved.addListener((tabId, { windowId }) => {
  void serialized(() => noteTabClosed(tabId)).catch(() => {});
  void guarded(async () => {
    const key = `converter:${windowId}`;
    const current = await api.storage.session.get([watcherKey, key]);
    if (current[watcherKey]?.includes(tabId)) await api.storage.session.set({ [watcherKey]: current[watcherKey].filter((id) => id !== tabId) });
    if (current[key] === tabId) await api.storage.session.remove(key);
  }).catch(() => {});
});
