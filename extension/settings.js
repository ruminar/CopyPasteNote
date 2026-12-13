// SPDX-License-Identifier: GPL-3.0-only
export const api = globalThis.browser ?? globalThis.chrome;
export const settingsKey = 'settings';
export const maxSourceLength = 250_000;
export const tableFormats = Object.freeze(['code-block', 'html-table']);

export const defaults = Object.freeze({
  schemaVersion: 2,
  copyTableFormat: 'code-block',
  destinations: Object.freeze([
    Object.freeze({ id: 'note', title: 'noteで記事作成', url: 'https://note.com/notes/new', tableFormat: 'code-block', visible: true, color: '#008000' }),
    Object.freeze({ id: 'civitai', title: 'Civitaiで記事作成', url: 'https://civitai.com/articles/create', tableFormat: 'html-table', visible: false, color: '#2563eb' }),
  ]),
});

function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

export function destinationUrl(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^https?:\/\//i.test(text) || /[\u0000-\u001f\u007f]/.test(text) || !URL.canParse(text)) return null;
  const url = new URL(text);
  return url.hostname && !url.username && !url.password ? url.href : null;
}

export function destinationColor(value = '') {
  if (typeof value !== 'string') return null;
  const color = value.trim().toLowerCase();
  return color === '' || /^#[0-9a-f]{6}$/.test(color) ? color : null;
}

function destinationRowError(index, message) {
  return new Error(`投稿先${index + 1}の${message}`);
}

export function validateDestination(input, index) {
  if (!record(input) || typeof input.id !== 'string' || !input.id.trim()) {
    throw destinationRowError(index, '識別子を確認してください。');
  }
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw destinationRowError(index, 'ボタンタイトルを入力してください。');
  const url = destinationUrl(input.url);
  if (!url) throw destinationRowError(index, '記事作成URLにHTTPまたはHTTPSの完全なURLを入力してください。');
  if (!tableFormats.includes(input.tableFormat)) throw destinationRowError(index, '表形式を確認してください。');
  if (typeof input.visible !== 'boolean') throw destinationRowError(index, 'ボタンの表示設定を確認してください。');
  const color = destinationColor(input.color);
  if (color === null) {
    throw destinationRowError(index, 'ボタンの色は #008000 のように指定してください。');
  }
  return { id: input.id.trim(), title, url, tableFormat: input.tableFormat, visible: input.visible, ...(color ? { color } : {}) };
}

export function validateDestinations(input) {
  if (!Array.isArray(input)) throw new Error('投稿先一覧を読み込めません。');
  const ids = new Set();
  return input.map((row, index) => {
    const destination = validateDestination(row, index);
    if (ids.has(destination.id)) throw destinationRowError(index, '識別子が重複しています。');
    ids.add(destination.id);
    return destination;
  });
}

export function validSource(source) {
  return typeof source === 'string' && source.length <= maxSourceLength && !!source.trim();
}

export async function readSettings() {
  const saved = (await api.storage.local.get(settingsKey))[settingsKey];
  if (saved === undefined) return { settings: structuredClone(defaults) };

  const copyTableFormat = tableFormats.includes(saved?.copyTableFormat) ? saved.copyTableFormat : defaults.copyTableFormat;
  if (record(saved) && (saved.schemaVersion === 1 || saved.schemaVersion === undefined)) {
    const settings = structuredClone(defaults);
    settings.copyTableFormat = copyTableFormat;
    if (typeof saved.showCreateNoteButton === 'boolean') settings.destinations[0].visible = saved.showCreateNoteButton;
    return { settings, migrated: true };
  }

  const settings = { schemaVersion: 2, copyTableFormat, destinations: [] };
  if (!record(saved) || saved.schemaVersion !== 2) return { settings, invalid: true };
  try {
    settings.destinations = validateDestinations(saved.destinations);
    return { settings, invalid: !tableFormats.includes(saved.copyTableFormat), draftDestinations: settings.destinations };
  } catch {
    return { settings, invalid: true, draftDestinations: Array.isArray(saved.destinations) ? saved.destinations : [] };
  }
}
