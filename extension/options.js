// SPDX-License-Identifier: GPL-3.0-only
import { api, defaults, destinationColor, destinationDisplayOrder, tableFormats,
  validateDestination, validateDestinations, SettingsError } from './settings.js';
import { localizePage, message } from './i18n.js';

localizePage();
const byId = (id) => document.getElementById(id);
const status = byId('status');
const save = byId('save');
const add = byId('add-destination');
const list = byId('destination-list');
const template = byId('destination-row');
let rows = [];

byId('version').textContent = api.runtime.getManifest().version;

function readDraft() {
  return rows.map(({ id, title, url, tableFormat, visible, color, displayOrder }) => ({
    id, title: title.value, url: url.value, tableFormat: tableFormat.value, visible: visible.checked,
    color: color.value, displayOrder: displayOrder.value,
  }));
}

function renderRows(destinations) {
  rows = destinations.map((destination, index) => {
    const element = template.content.firstElementChild.cloneNode(true);
    const control = (name) => element.querySelector(`[name="${name}"]`);
    const row = { element, id: destination.id, title: control('title'), url: control('url'),
      tableFormat: control('tableFormat'), visible: control('visible'), color: control('color'),
      displayOrder: control('displayOrder'), error: element.querySelector('.field-error') };
    const remove = control('remove');
    const number = index + 1;
    element.querySelector('legend').textContent = message('destinationLegend', [String(number)]);
    row.error.id = `destination-error-${number}`;
    element.setAttribute('aria-describedby', row.error.id);
    row.displayOrder.setAttribute('aria-describedby', row.error.id);
    row.title.value = destination.title;
    row.url.value = destination.url;
    row.tableFormat.value = destination.tableFormat;
    row.visible.checked = destination.visible;
    row.color.value = destination.color ?? '';
    row.displayOrder.value = destination.displayOrder;
    const swatch = element.querySelector('.color-swatch');
    const updateSwatch = () => { swatch.style.backgroundColor = destinationColor(row.color.value) ?? ''; };
    row.color.addEventListener('input', updateSwatch);
    updateSwatch();
    remove.setAttribute('aria-label', message('destinationRemoveLabel', [String(number)]));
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
      displayOrder: ['string', 'number'].includes(typeof row?.displayOrder) ? String(row.displayOrder) : '',
    };
  });
}

add.addEventListener('click', () => {
  const draft = readDraft();
  let maximum = 0n;
  for (const { displayOrder } of draft) {
    const value = BigInt(destinationDisplayOrder(displayOrder) ?? '0');
    if (value > maximum) maximum = value;
  }
  draft.push({ id: crypto.randomUUID(), title: '', url: '', tableFormat: defaults.copyTableFormat,
    visible: true, displayOrder: String(maximum + 10n) });
  renderRows(draft);
  rows.at(-1).title.focus();
});

byId('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (save.disabled) return;
  const draft = readDraft();
  let firstInvalid;
  for (const [index, row] of rows.entries()) {
    const orderInvalid = destinationDisplayOrder(draft[index].displayOrder) === null;
    row.displayOrder.setAttribute('aria-invalid', String(orderInvalid));
    try {
      validateDestination(draft[index], index);
      row.error.hidden = true;
      row.error.textContent = '';
    } catch (error) {
      row.error.textContent = error instanceof SettingsError ? error.message : message('settingsInvalidInput');
      row.error.hidden = false;
      firstInvalid ??= orderInvalid ? row.displayOrder : row.title;
    }
  }
  if (firstInvalid) {
    status.textContent = message('settingsInvalidInput');
    firstInvalid.focus();
    return;
  }

  save.disabled = add.disabled = true;
  for (const { element } of rows) element.disabled = true;
  try {
    const destinations = validateDestinations(draft);
    const reply = await api.runtime.sendMessage({ type: 'save-destinations', destinations });
    if (!reply?.ok) throw new SettingsError(reply?.error ?? message('settingsApplyFailed'));
    renderRows(destinations);
    status.textContent = message('settingsApplied');
  } catch (error) {
    status.textContent = error instanceof SettingsError ? error.message : message('settingsApplyFailed');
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
    status.textContent = message('settingsCloseFailed');
  }
});

const loaded = await api.runtime.sendMessage({ type: 'get-settings' }).catch(() => null);
if (!loaded?.settings || (loaded.invalid && !loaded.draftDestinations)) {
  status.textContent = message('settingsReadFailed');
} else {
  renderRows(loaded.invalid ? restoreDraft(loaded.draftDestinations) : loaded.settings.destinations);
  if (loaded.invalid) status.textContent = message('settingsStoredInvalid');
  save.disabled = add.disabled = false;
}
