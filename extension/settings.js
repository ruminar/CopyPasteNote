// SPDX-License-Identifier: GPL-3.0-only
import { message } from './i18n.js';

export const api = globalThis.browser ?? globalThis.chrome;
export const settingsKey = 'settings';
export const maxSourceLength = 250_000;
export const tableFormats = Object.freeze(['code-block', 'html-table']);

export const defaults = Object.freeze({
  schemaVersion: 2,
  copyTableFormat: 'code-block',
});

function initialSettings() {
  return {
    ...defaults,
    destinations: [
      { id: 'note', title: message('defaultNoteDestination'), url: 'https://note.com/notes/new',
        tableFormat: 'code-block', visible: true, color: '#008000', displayOrder: '10' },
      { id: 'civitai', title: message('defaultCivitaiDestination'), url: 'https://civitai.com/articles/create',
        tableFormat: 'html-table', visible: false, color: '#2563eb', displayOrder: '20' },
    ],
  };
}

export class SettingsError extends Error {}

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

export function destinationDisplayOrder(value) {
  if (Number.isSafeInteger(value)) value = String(value);
  if (typeof value !== 'string') return null;
  const order = value.trim();
  return /^\d+$/.test(order) ? order : null;
}

function destinationRowError(index, detail) {
  return new SettingsError(message('destinationError', [String(index + 1), detail]));
}

export function validateDestination(input, index) {
  if (!record(input) || typeof input.id !== 'string' || !input.id.trim()) {
    throw destinationRowError(index, message('invalidDestinationId'));
  }
  const displayOrder = destinationDisplayOrder(input.displayOrder);
  if (displayOrder === null) throw destinationRowError(index, message('invalidDestinationOrder'));
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw destinationRowError(index, message('invalidDestinationTitle'));
  const url = destinationUrl(input.url);
  if (!url) throw destinationRowError(index, message('invalidDestinationUrl'));
  if (!tableFormats.includes(input.tableFormat)) throw destinationRowError(index, message('invalidDestinationFormat'));
  if (typeof input.visible !== 'boolean') throw destinationRowError(index, message('invalidDestinationVisibility'));
  const color = destinationColor(input.color);
  if (color === null) {
    throw destinationRowError(index, message('invalidDestinationColor'));
  }
  return { id: input.id.trim(), title, url, tableFormat: input.tableFormat, visible: input.visible,
    displayOrder, ...(color ? { color } : {}) };
}

export function validateDestinations(input) {
  if (!Array.isArray(input)) throw new SettingsError(message('destinationsReadFailed'));
  const ids = new Set();
  const destinations = input.map((row, index) => {
    const destination = validateDestination(row, index);
    if (ids.has(destination.id)) throw destinationRowError(index, message('duplicateDestinationId'));
    ids.add(destination.id);
    return destination;
  });
  return destinations.sort((first, second) => {
    const left = BigInt(first.displayOrder);
    const right = BigInt(second.displayOrder);
    if (left === right) return 0;
    return left < right ? -1 : 1;
  });
}

export function validSource(source) {
  return typeof source === 'string' && source.length <= maxSourceLength && !!source.trim();
}

export async function readSettings() {
  const saved = (await api.storage.local.get(settingsKey))[settingsKey];
  if (saved === undefined) return { settings: initialSettings(), needsSave: true };

  const copyTableFormat = tableFormats.includes(saved?.copyTableFormat) ? saved.copyTableFormat : defaults.copyTableFormat;
  if (record(saved) && (saved.schemaVersion === 1 || saved.schemaVersion === undefined)) {
    const settings = initialSettings();
    settings.copyTableFormat = copyTableFormat;
    if (typeof saved.showCreateNoteButton === 'boolean') settings.destinations[0].visible = saved.showCreateNoteButton;
    return { settings, needsSave: true, clearLegacySession: true };
  }

  const settings = { schemaVersion: 2, copyTableFormat, destinations: [] };
  if (!record(saved) || saved.schemaVersion !== 2) return { settings, invalid: true };
  if (!Array.isArray(saved.destinations)) return { settings, invalid: true, draftDestinations: [] };
  let missingDisplayOrder = false;
  const draftDestinations = saved.destinations.map((row, index) => {
    if (!record(row) || row.displayOrder !== undefined) return row;
    missingDisplayOrder = true;
    return { ...row, displayOrder: String((index + 1) * 10) };
  });
  try {
    settings.destinations = validateDestinations(draftDestinations);
    const invalid = !tableFormats.includes(saved.copyTableFormat);
    return { settings, invalid, draftDestinations: settings.destinations, needsSave: missingDisplayOrder && !invalid };
  } catch {
    return { settings, invalid: true, draftDestinations };
  }
}
