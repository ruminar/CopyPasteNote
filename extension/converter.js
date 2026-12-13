// SPDX-License-Identifier: GPL-3.0-only
import { api, defaults, destinationUrl, maxSourceLength, settingsKey, validSource } from './settings.js';
import { convertMarkdown } from './markdown.js';

const byId = (id) => document.getElementById(id);
const source = byId('source');
const status = byId('status');
const preview = byId('preview');
const copy = byId('copy');
const tableFormat = byId('copyTableFormat');
const destinationButtons = byId('destinations');
let timer;
let latestSource;
let result;
let copyTableFormat = defaults.copyTableFormat;
let settingsRequest = 0;
let formatSaveRequest = 0;
let writing = false;

function syncActions() {
  const disabled = writing || !validSource(source.value) || (source.value === latestSource && !result?.html);
  copy.disabled = disabled;
  for (const button of destinationButtons.children) button.disabled = disabled;
}

function render() {
  clearTimeout(timer);
  const value = source.value;
  if (value === latestSource) return result;
  latestSource = value;
  byId('count').textContent = `${Array.from(value).length.toLocaleString('ja-JP')}文字`;
  try {
    result = validSource(value) ? convertMarkdown(value, { tableFormat: copyTableFormat }) : null;
    const view = new DOMParser().parseFromString(result?.html ?? '', 'text/html').body;
    for (const link of view.querySelectorAll('a')) link.removeAttribute('href');
    preview.replaceChildren(...view.childNodes);
    byId('warnings').textContent = value.length > maxSourceLength ? 'この原文は入力上限を超えています。' : (result?.warnings ?? []).join(' ');
  } catch {
    result = null;
    preview.replaceChildren();
    byId('warnings').textContent = 'Markdownを変換できませんでした。';
  }
  syncActions();
  return result;
}

function writeRichText(value) {
  return navigator.clipboard.write([new ClipboardItem({
    'text/html': new Blob([value.html], { type: 'text/html' }),
    'text/plain': new Blob([value.plainText], { type: 'text/plain' }),
  })]);
}

source.addEventListener('input', () => {
  clearTimeout(timer);
  syncActions();
  timer = setTimeout(render, 200);
});
byId('clear').addEventListener('click', () => { source.value = ''; status.textContent = ''; render(); source.focus(); });

copy.addEventListener('click', async () => {
  if (writing) return;
  const value = render();
  if (!value?.html) return;
  writing = true;
  syncActions();
  try {
    await writeRichText(value);
    status.textContent = '装飾付きの変換結果をコピーしました。';
  } catch {
    if (!window.confirm('装飾付きでコピーできませんでした。プレーンテキストでコピーしますか？')) {
      status.textContent = '装飾付きの変換結果をコピーできませんでした。';
      return;
    }
    try {
      await navigator.clipboard.writeText(value.plainText);
      status.textContent = 'プレーンテキストをコピーしました。';
    } catch {
      status.textContent = 'クリップボードに書き込めませんでした。';
    }
  } finally {
    writing = false;
    syncActions();
  }
});

async function launch(destination) {
  if (writing) return;
  const original = source.value;
  const url = destinationUrl(destination.url);
  if (!url || !validSource(original)) {
    status.textContent = url ? '投稿する原文を確認してください。' : '投稿先の記事作成URLを確認してください。';
    return;
  }

  let value;
  try {
    value = convertMarkdown(original, { tableFormat: destination.tableFormat });
  } catch {
    status.textContent = 'Markdownを変換できませんでした。';
    return;
  }
  if (!value.html) {
    status.textContent = 'コピーできる変換結果がありません。';
    return;
  }

  writing = true;
  syncActions();
  try {
    try {
      await writeRichText(value);
    } catch {
      status.textContent = '装飾付きの変換結果をコピーできませんでした。';
      return;
    }
    try {
      await api.tabs.create({ url, active: true });
      status.textContent = '変換結果をコピーしました。記事作成画面に貼り付けてください。';
    } catch {
      status.textContent = '変換結果はコピー済みです。投稿先のタブを開けませんでした。';
    }
  } finally {
    writing = false;
    syncActions();
  }
}

function contrastingTextColor(color) {
  const channels = [1, 3, 5].map((offset) => {
    const srgb = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const [red, green, blue] = channels;
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  // Black and white text have equal contrast at this luminance.
  return luminance > Math.sqrt(0.05 * 1.05) - 0.05 ? 'black' : 'white';
}

function renderDestinations(destinations) {
  const buttons = destinations.filter((destination) => destination.visible).map((destination) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = destination.title;
    if (destination.color) {
      button.style.backgroundColor = destination.color;
      button.style.borderColor = destination.color;
      button.style.color = contrastingTextColor(destination.color);
    }
    button.addEventListener('click', () => launch(destination));
    return button;
  });
  destinationButtons.replaceChildren(...buttons);
  syncActions();
}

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

async function syncSettings() {
  const request = ++settingsRequest;
  const loaded = await api.runtime.sendMessage({ type: 'get-settings' }).catch(() => null);
  if (request !== settingsRequest) return;
  const settings = loaded?.settings ?? { ...defaults, destinations: [] };
  renderDestinations(settings.destinations);
  if (tableFormat.disabled) {
    tableFormat.value = settings.copyTableFormat;
    applyTableFormat(settings.copyTableFormat);
    tableFormat.disabled = false;
  }
  if (!loaded?.settings || loaded.invalid) status.textContent = '保存した設定を読み込めませんでした。';
}

api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && settingsKey in changes) void syncSettings();
});
void syncSettings();
