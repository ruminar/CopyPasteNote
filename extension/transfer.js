// SPDX-License-Identifier: GPL-3.0-only
import { api, getSettings, hostPermission, matchesUrl, notePermission } from './settings.js';
import { convertMarkdown } from './markdown.js';
import { articleUrl, noteBody, noteDestination } from './note.js';

export const transferKey = 'transfer';
export const converterUrl = api.runtime.getURL('converter.html');
const heartbeatAlarm = 'transfer-deadline';
const failureAlarm = 'handoff-deadline';
const inputResultTimeout = 5000;
let queue = Promise.resolve();
let timer;

export function serialized(task) {
  const next = queue.then(task);
  queue = next.catch(() => {});
  return next;
}

export async function currentTransfer() {
  const transfer = (await api.storage.session.get(transferKey))[transferKey];
  if (transfer?.expiresAt <= Date.now()) {
    await clearTransfer();
    return null;
  }
  return transfer;
}

const save = (transfer) => api.storage.session.set({ [transferKey]: transfer });

async function clearTransfer() {
  clearTimeout(timer);
  await api.storage.session.remove(transferKey);
  await Promise.all([api.alarms.clear(heartbeatAlarm), api.alarms.clear(failureAlarm)]);
}

export async function notify(text) {
  await api.storage.session.set({ transferNotice: text });
  await api.action.setBadgeText({ text: text ? '!' : '' });
  await api.action.setTitle({ title: text || 'コピペnoteを開く' });
}

export async function openConverter(windowId, index) {
  const key = `converter:${windowId}`;
  const id = (await api.storage.session.get(key))[key];
  if (id !== undefined) {
    const tab = await api.tabs.get(id).catch(() => null);
    if (tab?.windowId === windowId && (tab.url === converterUrl || tab.pendingUrl === converterUrl)) {
      await api.tabs.update(id, { active: true });
      return id;
    }
  }
  const properties = { windowId, url: converterUrl };
  if (index !== undefined) properties.index = index;
  const tab = await api.tabs.create(properties);
  await api.storage.session.set({ [key]: tab.id });
  return tab.id;
}

async function handoff(transfer, reason) {
  clearTimeout(timer);
  const pending = { ...transfer, state: 'handoff', reason, converterTab: null };
  await save(pending);
  await api.alarms.clear(heartbeatAlarm);
  await api.alarms.create(failureAlarm, { when: pending.expiresAt });
  pending.converterTab = await openConverter(pending.windowId);
  await save(pending);
}

export async function converterReady(tab) {
  await api.storage.session.set({ [`converter:${tab.windowId}`]: tab.id });
  const transfer = await currentTransfer();
  if (transfer?.state !== 'handoff' || transfer.windowId !== tab.windowId) {
    const { transferNotice } = await api.storage.session.get('transferNotice');
    if (transferNotice) await notify('');
    return { notice: transferNotice };
  }
  if (transfer.converterTab === null) {
    transfer.converterTab = tab.id;
    await save(transfer);
  }
  if (transfer.converterTab !== tab.id) return {};
  if (!transfer.offered) {
    transfer.offered = true;
    await save(transfer);
  }
  return { id: transfer.id, original: transfer.original, reason: transfer.reason };
}

export async function converterReceived(id, tab) {
  const transfer = await currentTransfer();
  if (transfer?.state !== 'handoff' || transfer.id !== id || transfer.converterTab !== tab.id || !transfer.offered) return false;
  await clearTransfer();
  return true;
}

export async function startTransfer(original, source, windowId, preview = false) {
  if (await currentTransfer()) {
    await notify('転送中です。追加のコピーは通常どおり利用できます。');
    return { error: '別の転送を処理中です。' };
  }
  const transfer = {
    id: crypto.randomUUID(), original, source, windowId, state: 'opening', noteTab: null,
    deadline: Date.now() + 30_000, expiresAt: Date.now() + 600_000,
  };
  await api.alarms.create(failureAlarm, { when: transfer.expiresAt });
  await save(transfer);
  if (preview) {
    await handoff(transfer, 'コピーした原文を受け取りました。');
    return { ok: true };
  }
  if (!await api.permissions.contains(notePermission)) {
    await handoff(transfer, 'noteへのアクセスが未許可です。変換結果をコピーして手動で貼り付けられます。');
    return { ok: true };
  }
  try {
    const formatted = convertMarkdown(original);
    if (!formatted.html) throw Error();
    const tab = await api.tabs.create({ windowId, url: 'about:blank' });
    transfer.noteTab = tab.id;
    transfer.state = 'waiting';
    await save(transfer);
    await api.alarms.create(heartbeatAlarm, { when: transfer.deadline });
    await api.tabs.update(tab.id, { url: articleUrl });
    schedule();
  } catch {
    await handoff(transfer, 'noteの新規記事を準備できませんでした。変換結果を手動で貼り付けてください。');
  }
  return { ok: true };
}

async function enabled(transfer) {
  if (!await api.permissions.contains(notePermission)) return false;
  if (!transfer.source) return true;
  const { settings } = await getSettings();
  return settings.monitorEnabled && matchesUrl(transfer.source.url, settings.targetUrls) &&
    await api.permissions.contains({ origins: [hostPermission(transfer.source.url)] });
}

export async function cancelInactive() {
  const transfer = await currentTransfer();
  if (!transfer || !['opening', 'waiting', 'inserting'].includes(transfer.state) || await enabled(transfer)) return;
  if (transfer.state === 'inserting') {
    transfer.interrupted = true;
    await save(transfer);
    await notify('転送中に監視または権限が変更されました。noteの本文を確認してください。');
  } else if (transfer.source) {
    await clearTransfer();
    await notify('監視設定または権限の変更により、入力前に転送を中止しました。');
  } else {
    await handoff(transfer, 'noteへのアクセスが取り消されました。変換結果を手動で貼り付けてください。');
  }
}

export function schedule(delay = 300) {
  clearTimeout(timer);
  timer = setTimeout(() => void serialized(pollTransfer).catch(() => {}), delay);
}

export async function observeNoteNavigation(tabId, url) {
  const transfer = await currentTransfer();
  if (transfer?.state !== 'waiting' || transfer.noteTab !== tabId) return;
  if (noteDestination(url) === 'login') {
    if (!await enabled(transfer)) await cancelInactive();
    else await handoff(transfer, 'noteへのログインが必要です。ログイン後に変換結果を手動で貼り付けてください。');
    return;
  }
  schedule();
}

export async function noteTabClosed(tabId) {
  const transfer = await currentTransfer();
  if (transfer?.state === 'waiting' && transfer.noteTab === tabId) {
    await handoff(transfer, '転送先のタブが閉じました。変換結果を手動で貼り付けてください。');
  }
  if (transfer?.state === 'handoff' && transfer.converterTab === tabId) {
    await save({ ...transfer, converterTab: null, offered: false });
  }
}

async function pollTransfer() {
  const transfer = await currentTransfer();
  if (!transfer) return;
  if (transfer.state === 'inserting') {
    const remaining = (transfer.inputResultDeadline ?? transfer.deadline) - Date.now();
    if (remaining > 0) schedule(remaining);
    else await handoff(transfer, '入力結果を確認できませんでした。二重貼り付けを避けるため、noteの本文を確認してください。');
    return;
  }
  if (transfer.state !== 'waiting') return;
  if (!await enabled(transfer)) { await cancelInactive(); return; }
  const tab = await api.tabs.get(transfer.noteTab).catch(() => null);
  if (!tab) { await noteTabClosed(transfer.noteTab); return; }
  if (noteDestination(tab.url) === 'login') { await observeNoteNavigation(tab.id, tab.url); return; }
  if (transfer.deadline <= Date.now()) {
    await handoff(transfer, '時間内にnoteの本文欄を確認できませんでした。変換結果を手動で貼り付けてください。');
    return;
  }
  if (transfer.editorUrl && transfer.editorUrl !== tab.url) {
    await handoff(transfer, '転送先が変わりました。変換結果を手動で貼り付けてください。');
    return;
  }
  if (noteDestination(tab.url) !== 'editor' || (tab.pendingUrl && tab.pendingUrl !== tab.url)) { schedule(); return; }
  const [probe] = await api.scripting.executeScript({ target: { tabId: tab.id }, injectImmediately: true,
    func: noteBody, args: [tab.url] }).catch(() => []);
  if (probe?.documentId && transfer.editorDocumentId && transfer.editorDocumentId !== probe.documentId) {
    await handoff(transfer, '転送先が再読み込みされました。変換結果を手動で貼り付けてください。');
    return;
  }
  if (probe?.documentId && !transfer.editorDocumentId && ['ready', 'waiting'].includes(probe.result)) {
    transfer.editorDocumentId = probe.documentId;
    transfer.editorUrl = tab.url;
    await save(transfer);
  }
  if (!probe?.result || probe.result === 'waiting') { schedule(); return; }
  if (probe.result !== 'ready' || !probe.documentId) {
    await handoff(transfer, '新規記事の空の本文欄を確認できませんでした。変換結果を手動で貼り付けてください。');
    return;
  }
  const { html, plainText } = convertMarkdown(transfer.original);
  if (!await enabled(transfer)) { await cancelInactive(); return; }
  transfer.state = 'inserting';
  transfer.inputResultDeadline = Date.now() + inputResultTimeout;
  await save(transfer);
  if (!await enabled(transfer)) {
    transfer.state = 'waiting';
    await save(transfer);
    await cancelInactive();
    return;
  }
  if (transfer.deadline <= Date.now()) {
    await handoff(transfer, '時間内にnoteの本文欄を確認できませんでした。変換結果を手動で貼り付けてください。');
    return;
  }
  schedule(inputResultTimeout);
  const firefox = typeof api.runtime.getBrowserInfo === 'function';
  void api.scripting.executeScript({ target: { tabId: tab.id, documentIds: [transfer.editorDocumentId] }, injectImmediately: true, func: noteBody,
    world: firefox ? 'MAIN' : 'ISOLATED', args: firefox ? [tab.url, html, plainText, true] : [tab.url, html, plainText] })
    .then(([result]) => result?.result, () => null)
    .then((result) => serialized(() => finish(transfer.id, result))).catch(() => {});
}

async function finish(id, result) {
  const transfer = await currentTransfer();
  if (transfer?.id !== id || transfer.state !== 'inserting') return;
  if (result === 'completed') { await clearTransfer(); return; }
  if (result === 'waiting' && !transfer.interrupted) {
    transfer.state = 'waiting';
    await save(transfer);
    schedule();
    return;
  }
  const uncertain = transfer.interrupted || result === 'partial' || !result;
  await handoff(transfer, uncertain
    ? '本文が一部入力された可能性があります。貼り付ける前にnoteの本文を確認してください。'
    : 'noteに本文を入力できませんでした。変換結果を手動で貼り付けてください。');
}

api.alarms.onAlarm.addListener(({ name }) => {
  if (name === heartbeatAlarm || name === failureAlarm) void serialized(pollTransfer).catch(() => {});
});
void serialized(async () => {
  const transfer = await currentTransfer();
  if (transfer?.state === 'opening') await handoff(transfer, '転送を再開できませんでした。変換結果を手動で貼り付けてください。');
  if (transfer?.state === 'waiting') schedule();
}).catch(() => {});
