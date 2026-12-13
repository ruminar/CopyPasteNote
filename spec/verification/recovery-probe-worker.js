'use strict';

(() => {
  const spec = globalThis.recoveryProbe;
  const dashboardUrl = chrome.runtime.getURL('recovery-probe.html');
  const popupUrl = chrome.runtime.getURL('note-probe.html');
  const recoveryUrl = (id) => chrome.runtime.getURL(`recovery-window.html?id=${encodeURIComponent(id)}`);
  let queue = Promise.resolve();

  async function readTransfer() {
    const items = await chrome.storage.session.get(spec.sourceKey);
    const transfer = items[spec.sourceKey];
    if (!transfer || transfer.expiresAt > Date.now()) return transfer;
    await chrome.storage.session.remove(spec.sourceKey);
    return undefined;
  }

  async function saveTransfer(transfer) {
    await chrome.storage.session.set({ [spec.sourceKey]: transfer });
  }

  async function openRecovery(transfer, reason) {
    if (transfer.status !== 'waiting') throw new Error('入力待ちの試験転送がありません。');
    transfer.status = 'failed';
    transfer.reason = reason;
    await saveTransfer(transfer);
    const tab = await chrome.tabs.create({ url: recoveryUrl(transfer.id) });
    transfer.recoveryTab = tab.id;
    await saveTransfer(transfer);
    return { opened: true };
  }

  async function handle(message, sender) {
    if (!sender.url || (message.p08 !== 'missing-editor' && (!sender.tab || sender.frameId !== 0))) {
      throw new Error('試験用ページから実行してください。');
    }
    const transfer = await readTransfer();
    switch (message.p08) {
      case 'start': {
        if (sender.url !== dashboardUrl) break;
        const sample = spec.sample(message.mode);
        const next = { id: crypto.randomUUID(), mode: message.mode, status: 'waiting', original: sample.original, expiresAt: Date.now() + 600_000 };
        await saveTransfer(next);
        if (next.mode === 'missing') {
          const tab = await chrome.tabs.create({ url: spec.articleUrl });
          next.noteTab = tab.id;
          await saveTransfer(next);
        }
        return { id: next.id, status: next.status };
      }
      case 'login-redirect':
        if (sender.url === dashboardUrl && transfer?.mode === 'login' && spec.isLoginRedirect(message.url)) {
          return openRecovery(transfer, '未ログイン');
        }
        break;
      case 'missing-editor': {
        if (sender.url !== popupUrl || transfer?.mode !== 'missing' || transfer.noteTab !== message.tabId || !message.missing) break;
        const tab = await chrome.tabs.get(transfer.noteTab);
        if (tab.url && tab.url === message.url && spec.isEditor(tab.url)) return openRecovery(transfer, '本文欄未検出');
        break;
      }
      case 'read':
      case 'received':
        if (transfer?.id !== message.id || transfer?.status !== 'failed' ||
            transfer.recoveryTab !== sender.tab.id || sender.url !== recoveryUrl(transfer.id)) break;
        if (message.p08 === 'read') return { original: transfer.original, mode: transfer.mode, reason: transfer.reason };
        await chrome.storage.session.remove(spec.sourceKey);
        return { removed: (await chrome.storage.session.get(spec.sourceKey))[spec.sourceKey] === undefined };
    }
    throw new Error('試験転送の状態または対象タブを確認できません。');
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || typeof message?.p08 !== 'string') return false;
    const operation = queue.then(() => handle(message, sender));
    queue = operation.catch(() => {});
    operation.then(respond, (error) => respond({ error: error.message }));
    return true;
  });
})();
