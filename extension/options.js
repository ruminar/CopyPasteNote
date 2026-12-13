// SPDX-License-Identifier: GPL-3.0-only
import { api, booleanSettings, getSettings, normalizeSettings, onlyConversionSettingsChanged, originsFor, notePermission } from './settings.js';

const byId = (id) => document.getElementById(id);
const status = byId('status');
let savedSettings;

byId('version').textContent = api.runtime.getManifest().version;
void api.runtime.getPlatformInfo().then(({ os }) => {
  byId('android-shift-hint').hidden = os !== 'android';
}).catch(() => {});

function syncControls() {
  byId('monitor-fields').disabled = !byId('monitorEnabled').checked;
  byId('minLength').disabled = !byId('minLengthEnabled').checked;
}

async function showPermissions() {
  const rows = await Promise.all(originsFor(savedSettings?.targetUrls ?? []).map(async (origin) => {
    const row = document.createElement('li');
    row.textContent = `${origin.replace(/\/\*$/, '')}：${await api.permissions.contains({ origins: [origin] }) ? '許可済み' : '未許可'}`;
    return row;
  }));
  byId('permissions').replaceChildren(...rows);
}

function formSettings() {
  const values = Object.fromEntries(booleanSettings.map((key) => [key, byId(key).checked]));
  return normalizeSettings({ ...values, targetUrls: byId('targetUrls').value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    minLength: Number(byId('minLength').value), copyTableFormat: byId('copyTableFormat').value });
}

byId('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const save = byId('save');
  save.disabled = true;
  try {
    const settings = formSettings();
    const origins = originsFor(settings.targetUrls);
    const needed = settings.previewBeforeTransfer ? origins : [...origins, ...notePermission.origins];
    const granted = !settings.monitorEnabled || onlyConversionSettingsChanged(savedSettings, settings) ||
      await api.permissions.request({ origins: needed });
    const reply = await api.runtime.sendMessage({ type: 'save-settings', settings });
    if (!reply?.ok) throw new Error(reply?.error ?? '設定を適用できませんでした。');
    savedSettings = settings;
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
    const origins = originsFor(savedSettings?.targetUrls ?? []);
    if (origins.length) await api.permissions.remove({ origins });
    await showPermissions();
    status.textContent = '登録先の監視権限を解除しました。';
  } catch {
    status.textContent = '監視権限を解除できませんでした。';
  }
});

byId('close').addEventListener('click', async () => {
  try {
    const tab = await api.tabs.getCurrent();
    if (tab?.id === undefined) throw new Error();
    await api.tabs.remove(tab.id);
  } catch {
    status.textContent = '設定画面を閉じられませんでした。';
  }
});

byId('monitorEnabled').addEventListener('change', syncControls);
byId('minLengthEnabled').addEventListener('change', syncControls);
api.permissions.onAdded.addListener(() => void showPermissions());
api.permissions.onRemoved.addListener(() => void showPermissions());

const loaded = await getSettings();
savedSettings = loaded.settings;
for (const key of booleanSettings) byId(key).checked = loaded.settings[key];
byId('targetUrls').value = loaded.settings.targetUrls.join('\n');
byId('minLength').value = loaded.settings.minLength;
byId('copyTableFormat').value = loaded.settings.copyTableFormat;
if (loaded.invalid) status.textContent = '保存された設定を読み込めません。内容を確認して再度適用してください。';
syncControls();
byId('save').disabled = false;
await showPermissions();
