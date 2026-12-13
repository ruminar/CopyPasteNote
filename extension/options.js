// SPDX-License-Identifier: GPL-3.0-only
import { api, defaults, destinationColor, tableFormats, validateDestination, validateDestinations } from './settings.js';

const byId = (id) => document.getElementById(id);
const status = byId('status');
const save = byId('save');
const add = byId('add-destination');
const list = byId('destination-list');
const template = byId('destination-row');
let rows = [];

byId('version').textContent = api.runtime.getManifest().version;

function readDraft() {
  return rows.map(({ id, title, url, tableFormat, visible, color }) => ({
    id, title: title.value, url: url.value, tableFormat: tableFormat.value, visible: visible.checked, color: color.value,
  }));
}

function renderRows(destinations) {
  rows = destinations.map((destination, index) => {
    const element = template.content.firstElementChild.cloneNode(true);
    const control = (name) => element.querySelector(`[name="${name}"]`);
    const row = { element, id: destination.id, title: control('title'), url: control('url'),
      tableFormat: control('tableFormat'), visible: control('visible'), color: control('color'),
      error: element.querySelector('.field-error') };
    const up = control('up');
    const down = control('down');
    const remove = control('remove');
    const number = index + 1;
    element.querySelector('legend').textContent = `投稿先 ${number}`;
    row.error.id = `destination-error-${number}`;
    element.setAttribute('aria-describedby', row.error.id);
    row.title.value = destination.title;
    row.url.value = destination.url;
    row.tableFormat.value = destination.tableFormat;
    row.visible.checked = destination.visible;
    row.color.value = destination.color ?? '';
    const swatch = element.querySelector('.color-swatch');
    const updateSwatch = () => { swatch.style.backgroundColor = destinationColor(row.color.value) ?? ''; };
    row.color.addEventListener('input', updateSwatch);
    updateSwatch();
    up.disabled = index === 0;
    down.disabled = index === destinations.length - 1;
    up.setAttribute('aria-label', `投稿先 ${number} を上へ移動`);
    down.setAttribute('aria-label', `投稿先 ${number} を下へ移動`);
    remove.setAttribute('aria-label', `投稿先 ${number} を削除`);
    up.addEventListener('click', () => moveRow(index, -1));
    down.addEventListener('click', () => moveRow(index, 1));
    remove.addEventListener('click', () => {
      const draft = readDraft();
      draft.splice(index, 1);
      renderRows(draft);
      (rows[index]?.title ?? rows.at(-1)?.title ?? add).focus();
    });
    return row;
  });
  list.replaceChildren(...rows.map(({ element }) => element));
}

function moveRow(index, offset) {
  const draft = readDraft();
  const next = index + offset;
  [draft[index], draft[next]] = [draft[next], draft[index]];
  renderRows(draft);
  const control = rows[next].element.querySelector(offset < 0 ? '[name="up"]' : '[name="down"]');
  (control.disabled ? rows[next].title : control).focus();
}

function restoreDraft(input) {
  const ids = new Set();
  return input.map((row) => {
    const oldId = typeof row?.id === 'string' ? row.id.trim() : '';
    const id = oldId && !ids.has(oldId) ? oldId : crypto.randomUUID();
    ids.add(id);
    return {
      id, title: typeof row?.title === 'string' ? row.title : '',
      url: typeof row?.url === 'string' ? row.url : '',
      tableFormat: tableFormats.includes(row?.tableFormat) ? row.tableFormat : defaults.copyTableFormat,
      visible: row?.visible === true,
      color: typeof row?.color === 'string' ? row.color : '',
    };
  });
}

add.addEventListener('click', () => {
  const draft = readDraft();
  draft.push({ id: crypto.randomUUID(), title: '', url: '', tableFormat: defaults.copyTableFormat, visible: true });
  renderRows(draft);
  rows.at(-1).title.focus();
});

byId('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (save.disabled) return;
  const draft = readDraft();
  let firstInvalid;
  for (const [index, row] of rows.entries()) {
    try {
      validateDestination(draft[index], index);
      row.error.hidden = true;
      row.error.textContent = '';
    } catch (error) {
      row.error.textContent = error.message;
      row.error.hidden = false;
      firstInvalid ??= row;
    }
  }
  if (firstInvalid) {
    status.textContent = '入力内容を確認してください。';
    firstInvalid.title.focus();
    return;
  }

  save.disabled = add.disabled = true;
  for (const { element } of rows) element.disabled = true;
  try {
    const reply = await api.runtime.sendMessage({ type: 'save-destinations', destinations: validateDestinations(draft) });
    if (!reply?.ok) throw new Error(reply?.error ?? '設定を適用できませんでした。');
    status.textContent = '設定を適用しました。';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    save.disabled = add.disabled = false;
    for (const { element } of rows) element.disabled = false;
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

const loaded = await api.runtime.sendMessage({ type: 'get-settings' }).catch(() => null);
if (!loaded?.settings || (loaded.invalid && !loaded.draftDestinations)) {
  status.textContent = '保存された設定を読み込めませんでした。';
} else {
  renderRows(loaded.invalid ? restoreDraft(loaded.draftDestinations) : loaded.settings.destinations);
  if (loaded.invalid) status.textContent = '保存された設定に不正な項目があります。内容を確認して適用してください。';
  save.disabled = add.disabled = false;
}
