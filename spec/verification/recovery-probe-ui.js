'use strict';

const output = document.getElementById('p08-status');
const retry = document.getElementById('retry-recovery');
const spec = globalThis.recoveryProbe;

async function send(p08, data) {
  try {
    const response = await chrome.runtime.sendMessage({ p08, ...data });
    if (response?.error) throw new Error(response.error);
    return response;
  } catch (error) {
    output.textContent = error.message;
    return null;
  }
}

for (const mode of ['login', 'missing']) {
  document.getElementById(`start-${mode}`).addEventListener('click', async () => {
    try {
      if (mode === 'login' && !await chrome.permissions.request(spec.notePermission)) {
        output.textContent = 'noteのURLを確認する権限が許可されなかったため、試験を開始しませんでした。';
        return;
      }
      const transfer = await send('start', { mode });
      if (!transfer) return;
      output.textContent = mode === 'login'
        ? '新規作成先のタブでログイン画面への遷移を確認します。ログイン済みの場合は復旧画面を開きません。'
        : '開いた試験下書きのタブで拡張機能を開いてください。';
    } catch (error) {
      output.textContent = error.message;
    }
  });
}

retry.addEventListener('click', async () => {
  const result = await send('retry-recovery');
  if (result?.opened) output.textContent = '復旧用の変換ウィンドウを開きました。';
});

async function refreshRetry() {
  const result = await send('status');
  retry.hidden = !result?.canRetry;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && spec.sourceKey in changes) void refreshRetry();
});
void refreshRetry();
