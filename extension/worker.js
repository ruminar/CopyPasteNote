// SPDX-License-Identifier: GPL-3.0-only
import { api, readSettings, settingsKey, tableFormats, validateDestinations, SettingsError } from './settings.js';
import { message as localize } from './i18n.js';

const converterUrl = api.runtime.getURL('converter.html');
const optionsUrl = api.runtime.getURL('options.html');
let settingsQueue = Promise.resolve();
let openingQueue = Promise.resolve();
const openingTabs = new Map();

function withSettings(task) {
  const next = settingsQueue.then(async () => {
    const loaded = await readSettings();
    if (loaded.clearLegacySession) {
      const previous = await api.storage.session.get(null);
      const obsolete = Object.keys(previous).filter((key) =>
        ['transfer', 'transferNotice', 'watcherTabs'].includes(key) || key.startsWith('converter:'));
      if (obsolete.length) await api.storage.session.remove(obsolete);
    }
    if (loaded.needsSave) await api.storage.local.set({ [settingsKey]: loaded.settings });
    return task(loaded);
  });
  settingsQueue = next.catch(() => {});
  return next;
}

async function openConverter({ windowId, index }) {
  const contexts = await api.runtime.getContexts({
    contextTypes: ['TAB'], documentUrls: [converterUrl], windowIds: [windowId], frameIds: [0],
  }).catch(() => []);
  for (const { tabId } of contexts) {
    if (tabId >= 0 && await api.tabs.update(tabId, { active: true }).catch(() => null)) {
      openingTabs.delete(windowId);
      return;
    }
  }

  const pendingId = openingTabs.get(windowId);
  if (pendingId !== undefined) {
    const pending = await api.tabs.get(pendingId).catch(() => null);
    if (pending?.windowId === windowId && pending.status === 'loading' &&
        await api.tabs.update(pendingId, { active: true }).catch(() => null)) return;
    openingTabs.delete(windowId);
  }

  const tab = await api.tabs.create({ url: converterUrl, windowId, index: index + 1 });
  if (tab.id !== undefined && tab.status !== 'complete') openingTabs.set(windowId, tab.id);
}

api.action.onClicked.addListener((tab) => {
  openingQueue = openingQueue.then(() => openConverter(tab)).catch(() => {});
});

api.tabs.onRemoved.addListener((id, { windowId }) => {
  if (openingTabs.get(windowId) === id) openingTabs.delete(windowId);
});

api.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== api.runtime.id || sender.frameId !== 0 || !sender.tab ||
      ![converterUrl, optionsUrl].includes(sender.url) || typeof message?.type !== 'string') return false;

  const { type } = message;
  if (type === 'get-settings') {
    withSettings(({ settings, invalid, draftDestinations }) => ({
      settings, invalid, ...(invalid && sender.url === optionsUrl ? { draftDestinations } : {}),
    })).then(respond, () => respond({ error: localize('settingsReadFailed') }));
    return true;
  }

  const fromConverter = type === 'save-copy-table-format' && sender.url === converterUrl;
  const fromOptions = type === 'save-destinations' && sender.url === optionsUrl;
  if (!fromConverter && !fromOptions) return false;

  withSettings(async ({ settings, invalid, draftDestinations }) => {
    if (fromConverter) {
      if (invalid || !tableFormats.includes(message.copyTableFormat)) throw new SettingsError(localize('tableFormatSaveFailed'));
      settings.copyTableFormat = message.copyTableFormat;
    } else {
      if (invalid && !draftDestinations) throw new SettingsError(localize('settingsReadFailed'));
      settings.destinations = validateDestinations(message.destinations);
    }
    await api.storage.local.set({ [settingsKey]: settings });
    return { ok: true };
  }).then(respond, (error) => respond({ error: error instanceof SettingsError ? error.message : localize('settingsApplyFailed') }));
  return true;
});
