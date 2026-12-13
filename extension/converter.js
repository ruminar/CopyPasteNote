// SPDX-License-Identifier: GPL-3.0-only
import { api, defaults, getSettings, maxSourceLength, notePermission, settingsKey } from './settings.js';
import { convertMarkdown } from './markdown.js';

const byId = (id) => document.getElementById(id);
const source = byId('source');
const status = byId('status');
const preview = byId('preview');
const copy = byId('copy');
const tableFormat = byId('copyTableFormat');
const send = byId('send');
let timer;
let latestSource;
let result;
let copyTableFormat = defaults.copyTableFormat;
let settingsRequest = 0;
let formatSaveRequest = 0;
let receivedId;
let receiving = false;

function render() {
  clearTimeout(timer);
  const value = source.value;
  if (value === latestSource) return result;
  latestSource = value;
  byId('count').textContent = `${Array.from(value).length.toLocaleString('ja-JP')}文字`;
  try {
    result = value.trim() && value.length <= maxSourceLength ? convertMarkdown(value, { tableFormat: copyTableFormat }) : null;
    const view = new DOMParser().parseFromString(result?.html ?? '', 'text/html').body;
    for (const link of view.querySelectorAll('a')) link.removeAttribute('href');
    preview.replaceChildren(...view.childNodes);
    byId('warnings').textContent = value.length > maxSourceLength ? 'この原文は入力上限を超えています。' : (result?.warnings ?? []).join(' ');
  } catch {
    result = null;
    preview.replaceChildren();
    byId('warnings').textContent = 'Markdownを変換できませんでした。';
  }
  copy.disabled = send.disabled = !result?.html;
  return result;
}

source.addEventListener('input', () => {
  clearTimeout(timer);
  if (source.value.trim() && source.value.length <= maxSourceLength) copy.disabled = send.disabled = false;
  timer = setTimeout(render, 200);
});
byId('clear').addEventListener('click', () => { source.value = ''; status.textContent = ''; render(); source.focus(); });

byId('paste').addEventListener('click', async () => {
  try {
    if (!await api.permissions.request({ permissions: ['clipboardRead'] })) throw Error();
    const text = await navigator.clipboard.readText();
    if (!text) { status.textContent = 'クリップボードにテキストがありません。'; return; }
    const start = source.selectionStart;
    const end = source.selectionEnd;
    source.setRangeText(text, start, end, 'end');
    render();
    source.focus();
  } catch {
    status.textContent = '貼り付けボタンで読み取れませんでした。原文欄を選んで直接貼り付けてください。';
  }
});

copy.addEventListener('click', async () => {
  const value = render();
  if (!value?.html) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([value.html], { type: 'text/html' }),
      'text/plain': new Blob([value.plainText], { type: 'text/plain' }),
    })]);
    status.textContent = '装飾付きの変換結果をコピーしました。';
  } catch {
    if (!window.confirm('装飾付きでコピーできませんでした。プレーンテキストでコピーしますか？')) return;
    try {
      await navigator.clipboard.writeText(value.plainText);
      status.textContent = 'プレーンテキストをコピーしました。';
    } catch {
      status.textContent = 'クリップボードに書き込めませんでした。';
    }
  }
});

function applyTableFormat(format) {
  if (copyTableFormat === format) return;
  copyTableFormat = format;
  latestSource = undefined;
  render();
}

tableFormat.addEventListener('change', async () => {
  const format = tableFormat.value;
  const request = ++formatSaveRequest;
  applyTableFormat(format);
  try {
    const reply = await api.runtime.sendMessage({ type: 'save-copy-table-format', copyTableFormat: format });
    if (!reply?.ok) throw new Error();
  } catch {
    if (request === formatSaveRequest) status.textContent = '次に開く画面の表形式を保存できませんでした。';
  }
});

send.addEventListener('click', async () => {
  if (send.hidden || !render()?.html) return;
  const original = source.value;
  send.disabled = true;
  try {
    if (!await api.permissions.request(notePermission)) {
      status.textContent = 'noteへのアクセスが許可されませんでした。「変換結果をコピー」から貼り付けできます。';
      return;
    }
    const reply = await api.runtime.sendMessage({ type: 'manual-transfer', original });
    status.textContent = reply?.error ?? 'noteの新規記事を開いています。';
  } catch {
    status.textContent = 'noteの新規記事を開けませんでした。';
  } finally {
    send.disabled = !result?.html;
  }
});

async function receive() {
  if (receiving) return;
  receiving = true;
  try {
    const reply = await api.runtime.sendMessage({ type: 'converter-ready' });
    if (reply?.notice) status.textContent = reply.notice;
    if (!reply?.id || reply.id === receivedId) return;
    source.value = reply.original;
    render();
    status.textContent = reply.reason;
    receivedId = reply.id;
    await api.runtime.sendMessage({ type: 'converter-received', id: reply.id });
  } catch {
    status.textContent = '転送状況を確認できませんでした。';
  } finally {
    receiving = false;
  }
}

async function syncConversionSettings() {
  const request = ++settingsRequest;
  const { settings, invalid } = await getSettings().catch(() => ({ settings: defaults, invalid: true }));
  if (request !== settingsRequest) return;
  send.hidden = !settings.showCreateNoteButton;
  if (tableFormat.disabled) {
    tableFormat.value = settings.copyTableFormat;
    applyTableFormat(settings.copyTableFormat);
    tableFormat.disabled = false;
    if (invalid) status.textContent = '保存した表形式を読み込めませんでした。';
  }
}

api.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && ('transfer' in changes || 'transferNotice' in changes)) void receive();
  if (area === 'local' && settingsKey in changes) void syncConversionSettings();
});
window.addEventListener('focus', () => void receive());
void syncConversionSettings();
void receive();
