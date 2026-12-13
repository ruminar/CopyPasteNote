// SPDX-License-Identifier: GPL-3.0-only
import { api, getSettings, normalizeSettings, originsFor, notePermission } from './settings.js';

const byId = (id) => document.getElementById(id);
const flags = ['monitorEnabled', 'minLengthEnabled', 'requireShift', 'previewBeforeTransfer'];
const status = byId('status');
let savedOrigins = [];

function syncControls() {
  byId('monitor-fields').disabled = !byId('monitorEnabled').checked;
  byId('minLength').disabled = !byId('minLengthEnabled').checked;
}

async function showPermissions() {
  const rows = await Promise.all(savedOrigins.map(async (origin) => {
    const row = document.createElement('li');
    row.textContent = `${origin.replace(/\/\*$/, '')}：${await api.permissions.contains({ origins: [origin] }) ? '許可済み' : '未許可'}`;
    return row;
  }));
  byId('permissions').replaceChildren(...rows);
}

function formSettings() {
  const values = Object.fromEntries(flags.map((key) => [key, byId(key).checked]));
  return normalizeSettings({ ...values, targetUrls: byId('targetUrls').value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    minLength: Number(byId('minLength').value) });
}

byId('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const save = byId('save');
  save.disabled = true;
  try {
    const settings = formSettings();
    const origins = originsFor(settings.targetUrls);
    const needed = settings.previewBeforeTransfer ? origins : [...origins, ...notePermission.origins];
    const granted = !settings.monitorEnabled || await api.permissions.request({ origins: needed });
    const reply = await api.runtime.sendMessage({ type: 'save-settings', settings });
    if (!reply?.ok) throw new Error(reply?.error ?? '設定を適用できませんでした。');
    savedOrigins = origins;
    status.textContent = granted ? '設定を適用しました。' : '設定を保存しました。権限を許可されたサイトだけを監視します。';
    await showPermissions();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    save.disabled = false;
  }
});

byId('revoke').addEventListener('click', async () => {
  try {
    if (savedOrigins.length) await api.permissions.remove({ origins: savedOrigins });
    await showPermissions();
    status.textContent = '登録先の監視権限を解除しました。';
  } catch {
    status.textContent = '監視権限を解除できませんでした。';
  }
});

byId('monitorEnabled').addEventListener('change', syncControls);
byId('minLengthEnabled').addEventListener('change', syncControls);
api.permissions.onAdded.addListener(() => void showPermissions());
api.permissions.onRemoved.addListener(() => void showPermissions());

const loaded = await getSettings();
for (const key of flags) byId(key).checked = loaded.settings[key];
byId('targetUrls').value = loaded.settings.targetUrls.join('\n');
byId('minLength').value = loaded.settings.minLength;
if (loaded.invalid) status.textContent = '保存された設定を読み込めません。内容を確認して再度適用してください。';
syncControls();
savedOrigins = originsFor(loaded.settings.targetUrls);
byId('save').disabled = false;
await showPermissions();
