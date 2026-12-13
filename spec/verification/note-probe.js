'use strict';

const extension = globalThis.browser ?? globalThis.chrome;
const form = document.getElementById('probe');
const statusOutput = document.getElementById('status');

function probeNotePaste(expectedUrl, html, plain) {
  if (window.top !== window || location.href !== expectedUrl) {
    throw new Error('入力先のタブが変わりました。');
  }
  const editors = document.querySelectorAll('div.ProseMirror.note-common-styles__textnote-body[contenteditable="true"][role="textbox"]');
  const titles = document.querySelectorAll('textarea[placeholder="記事タイトル"]');
  const editor = editors[0];
  if (editors.length !== 1 || titles.length !== 1 || titles[0].value ||
      editor.querySelector('img, video, audio, iframe, table, hr') || editor.textContent.trim() ||
      editor.children.length > 1 || (editor.firstElementChild && editor.firstElementChild.tagName !== 'P')) {
    throw new Error('空のタイトルと空の本文欄を確認できません。');
  }
  const data = new DataTransfer();
  data.setData('text/html', html);
  data.setData('text/plain', plain);
  editor.focus();
  editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
  return editor.textContent.includes('転送試験の大見出し') && editor.textContent.includes('表の後');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const url = new URL(document.getElementById('draft-url').value);
  const [tab] = await extension.tabs.query({ active: true, currentWindow: true });
  if (url.origin !== 'https://editor.note.com' || !/^\/notes\/n[a-f0-9]+\/edit\/$/.test(url.pathname) || tab?.url !== url.href) {
    statusOutput.textContent = '表示中の試験用下書きの編集URLを入力してください。';
    return;
  }

  form.querySelector('button').disabled = true;
  try {
    const [injection] = await extension.scripting.executeScript({
      target: { tabId: tab.id },
      func: probeNotePaste,
      args: [url.href, sampleHtml, samplePlain],
    });
    statusOutput.textContent = injection?.result
      ? '試験文の先頭と末尾を確認しました。下書き保存後に再読み込みしてください。'
      : '試験文の先頭と末尾を確認できません。入力欄の状態を確認してください。';
  } catch (error) {
    statusOutput.textContent = `試験を中止しました。${error.message}`;
  }
});
