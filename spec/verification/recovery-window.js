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
  const receipt = await getRecovery('received');
  if (!receipt.removed) throw new Error('一時領域の原文を破棄できません。');

  stateOutput.textContent = `${transfer.reason}で転送を中止しました。Markdown原文は試験原文と一致し、一時領域からは破棄しました。`;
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
}

void loadOriginal().catch((error) => { stateOutput.textContent = error.message; });
