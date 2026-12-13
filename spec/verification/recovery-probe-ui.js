'use strict';

const output = document.getElementById('p08-status');
const redirect = document.getElementById('login-result');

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
    const transfer = await send('start', { mode });
    if (!transfer) return;
    redirect.hidden = mode !== 'login';
    output.textContent = mode === 'login'
      ? '試験原文を一時領域に保持しました。InPrivateで確認したログインURLを入力してください。'
      : '試験原文を一時領域に保持しました。開いた試験下書きのタブで拡張機能を開いてください。';
  });
}

redirect.addEventListener('submit', async (event) => {
  event.preventDefault();
  const result = await send('login-redirect', { url: document.getElementById('redirect-url').value });
  if (result?.opened) output.textContent = '復旧用の変換ウィンドウを開きました。';
});
