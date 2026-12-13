// SPDX-License-Identifier: GPL-3.0-only
export const api = globalThis.browser ?? globalThis.chrome;
export const settingsKey = 'settings';
export const notePermission = { origins: ['https://note.com/*', 'https://editor.note.com/*'] };
export const maxSourceLength = 250_000;
export const defaults = Object.freeze({ schemaVersion: 1, monitorEnabled: false, targetUrls: [], minLengthEnabled: true,
  minLength: 500, requireShift: true, previewBeforeTransfer: false, showCreateNoteButton: true, copyTableFormat: 'code-block' });

export const booleanSettings = ['monitorEnabled', 'minLengthEnabled', 'requireShift', 'previewBeforeTransfer', 'showCreateNoteButton'];

export function parsePatterns(input) {
  if (!Array.isArray(input) || input.length > 100) throw new Error('監視URLは100行以内で指定してください。');
  const patterns = new Set();
  for (const [index, value] of input.entries()) {
    const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
    if (!url || url.protocol !== 'https:' || url.port || url.username || url.password ||
        !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(url.hostname) || !url.hostname.includes('.') ||
        url.hostname === 'note.com' || url.hostname.endsWith('.note.com')) {
      throw new Error(`監視URLの${index + 1}行目を確認してください。note以外のHTTPS URLを指定します。`);
    }
    patterns.add(url.origin + url.pathname);
  }
  return [...patterns];
}

export function normalizeSettings(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || (input.schemaVersion ?? 1) !== 1) throw new Error('設定を読み込めません。');
  const settings = { ...defaults };
  for (const key of booleanSettings) {
    if (key in input && typeof input[key] !== 'boolean') throw new Error('設定を読み込めません。');
    settings[key] = input[key] ?? defaults[key];
  }
  settings.targetUrls = parsePatterns(input.targetUrls ?? []);
  settings.minLength = input.minLength ?? defaults.minLength;
  settings.copyTableFormat = input.copyTableFormat ?? defaults.copyTableFormat;
  if (!['code-block', 'html-table'].includes(settings.copyTableFormat)) throw new Error('コピー時の表の出力形式を確認してください。');
  if (!Number.isSafeInteger(settings.minLength) || settings.minLength < 1 || settings.minLength > maxSourceLength) throw new Error('最小文字数を確認してください。');
  if (settings.monitorEnabled && !settings.targetUrls.length) throw new Error('監視対象のURLを1件以上入力してください。');
  return settings;
}

export function onlyConversionSettingsChanged(previous, next) {
  return (previous.showCreateNoteButton !== next.showCreateNoteButton || previous.copyTableFormat !== next.copyTableFormat) &&
    booleanSettings.every((key) => key === 'showCreateNoteButton' || previous[key] === next[key]) &&
    previous.minLength === next.minLength && previous.targetUrls.length === next.targetUrls.length &&
    previous.targetUrls.every((url, index) => url === next.targetUrls[index]);
}

export function matchesUrl(url, patterns) {
  if (!url || !URL.canParse(url)) return false;
  const actual = new URL(url);
  return patterns.some((pattern) => {
    const target = new URL(pattern);
    if (target.origin !== actual.origin) return false;
    const parts = target.pathname.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`^${parts.join('.*')}$`).test(actual.pathname);
  });
}

export const hostPermission = (url) => `${new URL(url).origin}/*`;
export const originsFor = (patterns) => [...new Set(patterns.map(hostPermission))];

export function validSource(source) {
  return typeof source === 'string' && source.length <= maxSourceLength && !!source.trim();
}

export function passesTrigger(source, shift, settings) {
  return validSource(source) && (!settings.requireShift || shift === true) &&
    (!settings.minLengthEnabled || Array.from(source.trim()).length >= settings.minLength);
}

export async function getSettings() {
  const saved = (await api.storage.local.get(settingsKey))[settingsKey];
  try {
    return { settings: normalizeSettings(saved) };
  } catch {
    return { settings: normalizeSettings(), invalid: true };
  }
}
