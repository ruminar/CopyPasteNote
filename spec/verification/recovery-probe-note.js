'use strict';

(() => {
  const spec = globalThis.recoveryProbe;
  const button = document.getElementById('p08-observe-missing');
  const output = document.getElementById('p08-note-status');
  void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
    if (!tab?.url || !spec.isEditor(tab.url)) return;
    button.hidden = false;
    button.addEventListener('click', async () => {
      try {
        const [check] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (url, selector) => {
            if (location.href !== url) return false;
            const existing = document.querySelectorAll(selector);
            // Model a changed editor selector on the real page without changing its DOM.
            return existing.length === 1 && !existing[0].textContent.trim() &&
              !document.querySelector(`${selector}[data-p08-no-longer-present]`);
          },
          args: [tab.url, spec.bodySelector],
        });
        if (!check?.result) throw new Error('空の試験用本文欄を確認できません。');
        const response = await chrome.runtime.sendMessage({ p08: 'missing-editor', tabId: tab.id, url: tab.url, missing: true });
        if (!response?.opened) throw new Error(response?.error ?? '復旧ウィンドウを開けませんでした。');
      } catch (error) {
        output.textContent = error.message;
      }
    });
  });
})();
