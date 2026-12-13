'use strict';

const spec = globalThis.monitorProbeSpec;
const report = document.getElementById('report');
const body = document.getElementById('body');
let transferId = null;

function render(result) {
  if (result?.error || !result) throw new Error(result?.error ?? '試験状態を取得できません。');
  const currentId = result.transfer?.id ?? null;
  if (transferId !== currentId) body.value = '';
  transferId = currentId;
  if (result.body) body.value = result.body;

  const lines = [
    `監視設定 ${result.enabled ? 'ON' : 'OFF'}／IANA権限 ${result.granted ? '許可' : 'なし'}／動的登録 ${result.registered ? 'あり' : 'なし'}`,
  ];
  for (const [key, label] of [['target', '登録URL'], ['otherPath', '同一ホストの未登録URL'], ['otherHost', '別ホスト']]) {
    const state = result.contents[key];
    const status = !result.tabs[key] ? '試験タブなし' : !state ? '応答なし' :
      `リスナー ${state.listening ? 'あり' : 'なし'}／検知 ${state.copies}回`;
    lines.push(`${label} ${status}`);
  }
  lines.push(`受理 ${result.accepted}件`);
  if (result.transfer) {
    const { id, status, reason } = result.transfer;
    lines.push(`転送${id} ${status}${reason ? `（${reason}）` : ''}`);
  }
  lines.push(`試験用の本文欄 ${body.value ? '入力あり' : '空'}`);
  report.textContent = lines.join('\n');
}

async function send(p03, id) {
  try {
    render(await chrome.runtime.sendMessage({ p03, id }));
  } catch (error) {
    report.textContent = error.message;
  }
}

for (const p03 of ['open-tabs', 'on', 'off', 'refresh']) {
  document.getElementById(p03).addEventListener('click', () => void send(p03));
}
document.getElementById('ready').addEventListener('click', () => void send('ready', transferId));
document.getElementById('request-site').addEventListener('click', async () => {
  try {
    await chrome.permissions.request(spec.permission);
    await send('refresh');
  } catch (error) {
    report.textContent = error.message;
  }
});
document.getElementById('remove-site').addEventListener('click', async () => {
  try {
    await chrome.permissions.remove(spec.permission);
    await send('refresh');
  } catch (error) {
    report.textContent = error.message;
  }
});
void send('refresh');
