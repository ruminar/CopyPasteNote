'use strict';

const stateOutput = document.getElementById('recovery-state');
const copyButton = document.getElementById('recovery-copy');
const copyOutput = document.getElementById('recovery-copy-state');
const id = new URL(location.href).searchParams.get('id');

async function getRecovery(p08) {
  const value = await chrome.runtime.sendMessage({ p08, id });
  if (value?.error || !value) throw new Error(value?.error ?? '試験原文を取得できません。');
  return value;
}

async function loadOriginal() {
  const transfer = await getRecovery('read');
  const sample = globalThis.recoveryProbe.sample(transfer.mode);
  const source = document.getElementById('recovery-source');
  source.value = transfer.original;
  if (source.value !== sample.original) throw new Error('受け取った原文と試験原文が一致しません。');

  const status = `${transfer.reason}で転送を中止しました。Markdown原文は試験原文と一致しました。`;
  stateOutput.textContent = status;
  copyButton.disabled = false;
  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([sample.html], { type: 'text/html' }),
        'text/plain': new Blob([sample.plain], { type: 'text/plain' }),
      })]);
      copyOutput.textContent = 'HTMLとプレーンテキストをコピーしました。noteの本文欄に貼り付けてください。';
    } catch (error) {
      copyOutput.textContent = `コピーできませんでした。${error.message}`;
    }
  });

  try {
    const receipt = await getRecovery('received');
    if (!receipt.removed) throw new Error('破棄の応答がありません。');
    stateOutput.textContent = `${status}一時領域から原文を破棄しました。`;
  } catch {
    stateOutput.textContent = `${status}一時領域からの破棄を確認できませんでした。`;
  }
}

void loadOriginal().catch((error) => { stateOutput.textContent = error.message; });
