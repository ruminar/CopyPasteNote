'use strict';

(() => {
  const spec = globalThis.recoveryProbe;
  const dashboardUrl = chrome.runtime.getURL('recovery-probe.html');
  const popupUrl = chrome.runtime.getURL('note-probe.html');
  const recoveryUrl = (id) => chrome.runtime.getURL(`recovery-window.html?id=${encodeURIComponent(id)}`);
  const expiryAlarm = 'p08-expire-transfer';
  const transferLifetime = 10 * 60_000;
  let queue = Promise.resolve();

  function enqueue(task) {
    const operation = queue.then(task);
    queue = operation.catch(() => {});
    return operation;
  }

  async function removeTransfer() {
    await chrome.storage.session.remove(spec.sourceKey);
    await chrome.alarms.clear(expiryAlarm);
  }

  async function readTransfer() {
    const items = await chrome.storage.session.get(spec.sourceKey);
    const transfer = items[spec.sourceKey];
    if (!transfer || transfer.expiresAt > Date.now()) return transfer;
    await removeTransfer();
    return undefined;
  }

  async function saveTransfer(transfer) {
    await chrome.storage.session.set({ [spec.sourceKey]: transfer });
  }

  async function openRecovery(transfer) {
    const url = recoveryUrl(transfer.id);
    if (transfer.recoveryTab !== undefined) {
      const tab = await chrome.tabs.get(transfer.recoveryTab).catch(() => null);
      if (tab?.url === url || tab?.pendingUrl === url) {
        await chrome.tabs.update(tab.id, { active: true });
        return { opened: true };
      }
    }
    const tab = await chrome.tabs.create({ url });
    transfer.recoveryTab = tab.id;
    delete transfer.readBy;
    await saveTransfer(transfer);
    return { opened: true };
  }

  async function failTransfer(transfer, reason) {
    transfer.status = 'failed';
    transfer.reason = reason;
    await saveTransfer(transfer);
    return openRecovery(transfer);
  }

  async function handle(message, sender) {
    if (!sender.url || (message.p08 !== 'missing-editor' && (!sender.tab || sender.frameId !== 0))) {
      throw new Error('試験用ページから実行してください。');
    }
    const transfer = await readTransfer();
    switch (message.p08) {
      case 'start': {
        if (sender.url !== dashboardUrl) break;
        if (transfer) throw new Error('処理中の試験転送があります。');
        const sample = spec.sample(message.mode);
        if (message.mode === 'login' && !await chrome.permissions.contains(spec.notePermission)) {
          throw new Error('noteのURLを確認する権限がありません。');
        }
        const next = {
          id: crypto.randomUUID(), mode: message.mode, status: 'waiting', original: sample.original,
          expiresAt: Date.now() + transferLifetime,
        };
        await chrome.alarms.create(expiryAlarm, { when: next.expiresAt });
        await saveTransfer(next);
        try {
          const tab = await chrome.tabs.create({ url: spec.articleUrl, windowId: sender.tab.windowId });
          next.noteTab = tab.id;
        } catch {
          return failTransfer(next, '新規記事を開けないエラー');
        }
        await saveTransfer(next);
        return { id: next.id, status: next.status };
      }
      case 'status':
        if (sender.url === dashboardUrl) return { canRetry: transfer?.status === 'failed' };
        break;
      case 'retry-recovery':
        if (sender.url === dashboardUrl && transfer?.status === 'failed') return openRecovery(transfer);
        break;
      case 'missing-editor': {
        if (sender.url !== popupUrl || transfer?.mode !== 'missing' || transfer.status !== 'waiting' ||
            transfer.noteTab !== message.tabId || !message.missing) break;
        const tab = await chrome.tabs.get(transfer.noteTab);
        if (tab.url === message.url && spec.isEditor(tab.url)) return failTransfer(transfer, '本文欄未検出');
        break;
      }
      case 'read':
      case 'received':
        if (transfer?.id !== message.id || transfer?.status !== 'failed' ||
            transfer.recoveryTab !== sender.tab.id || sender.url !== recoveryUrl(transfer.id)) break;
        if (message.p08 === 'read') {
          transfer.readBy = sender.tab.id;
          await saveTransfer(transfer);
          return { original: transfer.original, mode: transfer.mode, reason: transfer.reason };
        }
        if (transfer.readBy !== sender.tab.id) break;
        await removeTransfer();
        return { removed: true };
    }
    throw new Error('試験転送の状態または対象タブを確認できません。');
  }

  chrome.tabs.onUpdated.addListener((tabId, { url }) => {
    const isLogin = spec.isLoginRedirect(url);
    if (!isLogin && !spec.isEditor(url)) return;
    void enqueue(async () => {
      const transfer = await readTransfer();
      if (transfer?.mode !== 'login' || transfer.status !== 'waiting' || transfer.noteTab !== tabId ||
          !await chrome.permissions.contains(spec.notePermission)) return;
      if (isLogin) {
        await failTransfer(transfer, '未ログイン');
        return;
      }
      const current = await chrome.tabs.get(tabId).catch(() => null);
      if (current?.url === url) await removeTransfer();
    }).catch(() => {});
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void enqueue(async () => {
      const transfer = await readTransfer();
      if (transfer?.noteTab === tabId && transfer.status === 'waiting') await failTransfer(transfer, '転送先タブの閉鎖');
    }).catch(() => {});
  });

  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === expiryAlarm) void enqueue(readTransfer).catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || typeof message?.p08 !== 'string') return false;
    enqueue(() => handle(message, sender)).then(respond, (error) => respond({ error: error.message }));
    return true;
  });
})();
