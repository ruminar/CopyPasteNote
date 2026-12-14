// SPDX-License-Identifier: GPL-3.0-only
import { api, defaults, destinationUrl, maxSourceLength, settingsKey, validSource } from './settings.js';
import { convertMarkdown } from './markdown.js';
import { localizePage, message } from './i18n.js';

const numberFormat = new Intl.NumberFormat(localizePage());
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

function updateCount(length) {
  byId('count').textContent = message('characterCount', [numberFormat.format(length)]);
}
updateCount(0);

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
  updateCount(Array.from(value).length);
  try {
    result = validSource(value) ? convertMarkdown(value, { tableFormat: copyTableFormat }) : null;
    const view = new DOMParser().parseFromString(result?.html ?? '', 'text/html').body;
    for (const link of view.querySelectorAll('a')) link.removeAttribute('href');
    preview.replaceChildren(...view.childNodes);
    byId('warnings').textContent = value.length > maxSourceLength
      ? message('sourceTooLong') : (result?.warnings ?? []).map((key) => message(key)).join(' ');
  } catch {
    result = null;
    preview.replaceChildren();
    byId('warnings').textContent = message('conversionFailed');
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
    status.textContent = message('richCopied');
  } catch {
    if (!window.confirm(message('richCopyFallback'))) {
      status.textContent = message('richCopyFailed');
      return;
    }
    try {
      await navigator.clipboard.writeText(value.plainText);
      status.textContent = message('plainCopied');
    } catch {
      status.textContent = message('clipboardFailed');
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
    status.textContent = url ? message('invalidLaunchSource') : message('invalidLaunchUrl');
    return;
  }

  let value;
  try {
    value = convertMarkdown(original, { tableFormat: destination.tableFormat });
  } catch {
    status.textContent = message('conversionFailed');
    return;
  }
  if (!value.html) {
    status.textContent = message('noCopyContent');
    return;
  }

  writing = true;
  syncActions();
  try {
    try {
      await writeRichText(value);
    } catch {
      status.textContent = message('richCopyFailed');
      return;
    }
    try {
      await api.tabs.create({ url, active: true });
      status.textContent = message('launchDone');
    } catch {
      status.textContent = message('launchOpenFailed');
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
    if (request === formatSaveRequest) status.textContent = message('tableFormatSaveFailed');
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
  if (!loaded?.settings || loaded.invalid) status.textContent = message('settingsReadFailed');
}

api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && settingsKey in changes) void syncSettings();
});
void syncSettings();
