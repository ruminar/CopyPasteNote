'use strict';

importScripts('monitor-probe-targets.js', 'recovery-probe-common.js', 'recovery-probe-worker.js');

const spec = globalThis.monitorProbeSpec;
const contentFiles = ['monitor-probe-targets.js', 'monitor-probe-content.js'];
const matches = [spec.target, `${spec.target}?*`];
const editorUrl = chrome.runtime.getURL('monitor-probe.html');
let queue = Promise.resolve();

function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

async function readState() {
  const result = await chrome.storage.session.get(spec.sessionKey);
  return result[spec.sessionKey] ?? { enabled: false, dashboardTab: null, tabs: {}, accepted: 0, transfer: null };
}

async function saveState(state) {
  await chrome.storage.session.set({ [spec.sessionKey]: state });
}

async function registered() {
  return (await chrome.scripting.getRegisteredContentScripts({ ids: [spec.registration] })).length === 1;
}

async function inject(tabId, url) {
  if (!url || !spec.matches(url)) return;
  await chrome.scripting.executeScript({ target: { tabId }, files: contentFiles });
}

async function reconcile(state) {
  const granted = await chrome.permissions.contains(spec.permission);
  const enabled = state.enabled && granted;
  if (!enabled && state.transfer?.status === 'waiting') {
    state.transfer.status = 'cancelled';
    state.transfer.reason = state.enabled ? '権限撤回' : '監視OFF';
  }

  // Update the gate in existing documents before changing the registration for future loads.
  await chrome.storage.local.set({ [spec.gateKey]: enabled });
  const hasRegistration = await registered();
  if (!enabled && hasRegistration) {
    await chrome.scripting.unregisterContentScripts({ ids: [spec.registration] });
  } else if (enabled && !hasRegistration) {
    await chrome.scripting.registerContentScripts([{
      id: spec.registration, matches, js: contentFiles, allFrames: false,
      runAt: 'document_idle', persistAcrossSessions: false,
    }]);
    const tabs = await chrome.tabs.query({ url: matches });
    await Promise.allSettled(tabs.map((tab) => inject(tab.id, tab.url)));
  }
  await saveState(state);
}

async function inspectTabs(tabs) {
  const rows = await Promise.all(Object.entries(tabs).map(async ([key, tabId]) => {
    try {
      const reply = await chrome.tabs.sendMessage(tabId, { p03: 'inspect-content' }, { frameId: 0 });
      return [key, reply ?? null];
    } catch {
      return [key, null];
    }
  }));
  return Object.fromEntries(rows);
}

async function snapshot(state) {
  return {
    ...state, granted: await chrome.permissions.contains(spec.permission),
    registered: await registered(), contents: await inspectTabs(state.tabs),
  };
}

async function handle(message, sender) {
  const state = await readState();
  if (message.p03 === 'copied') {
    if (!state.enabled || sender.frameId !== 0 || !sender.tab || !sender.url ||
        !spec.matches(sender.url) || !await chrome.permissions.contains(spec.permission)) return null;
    const current = await chrome.tabs.get(sender.tab.id);
    if (!current.url || !spec.matches(current.url) || state.transfer?.status === 'waiting') return null;
    state.accepted++;
    state.transfer = { id: state.accepted, status: 'waiting', source: sender.tab.id };
    await saveState(state);
    return null;
  }
  if (sender.url !== editorUrl || !sender.tab || sender.frameId !== 0) return null;

  switch (message.p03) {
    case 'open-tabs': {
      for (const key of ['target', 'otherPath', 'otherHost']) {
        if (state.tabs[key]) continue;
        const tab = await chrome.tabs.create({ url: spec[key], active: false });
        state.tabs[key] = tab.id;
      }
      state.dashboardTab = sender.tab.id;
      await saveState(state);
      break;
    }
    case 'on':
    case 'off':
      state.enabled = message.p03 === 'on';
      await reconcile(state);
      break;
    case 'ready': {
      if (state.dashboardTab !== sender.tab.id || state.transfer?.id !== message.id || state.transfer?.status !== 'waiting') break;
      const source = await chrome.tabs.get(state.transfer.source).catch(() => null);
      if (!state.enabled || !await chrome.permissions.contains(spec.permission)) {
        await reconcile(state);
        break;
      }
      if (!source?.url || !spec.matches(source.url)) {
        state.transfer.status = 'cancelled';
        state.transfer.reason = 'URL不一致';
        await saveState(state);
        break;
      }
      state.transfer.status = 'completed';
      await saveState(state);
      return { ...await snapshot(state), body: 'P-03 固定の試験本文' };
    }
  }
  return snapshot(state);
}

function permissionsChanged({ origins }) {
  if (origins?.includes(spec.permission.origins[0])) void enqueue(async () => reconcile(await readState())).catch(console.error);
}

chrome.permissions.onAdded.addListener(permissionsChanged);
chrome.permissions.onRemoved.addListener(permissionsChanged);
chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (!changes.url || !spec.matches(changes.url)) return;
  void enqueue(async () => {
    const state = await readState();
    if (state.enabled && await chrome.permissions.contains(spec.permission)) await inject(tabId, changes.url);
  }).catch(() => {});
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || typeof message?.p03 !== 'string') return false;
  enqueue(() => handle(message, sender)).then(respond, (error) => respond({ error: error.message }));
  return true;
});
