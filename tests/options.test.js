// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';

function control() {
  const handlers = new Map();
  return {
    handlers,
    addEventListener(type, handler) { handlers.set(type, handler); },
    setAttribute() {},
    focus() { this.focused = true; },
    replaceChildren(...children) { this.children = children; },
  };
}

function destinationRow() {
  const controls = Object.fromEntries(
    ['title', 'url', 'tableFormat', 'visible', 'up', 'down', 'remove'].map((name) => [name, control()]),
  );
  const legend = control();
  const error = control();
  return {
    ...control(), controls, error,
    querySelector(selector) {
      if (selector === 'legend') return legend;
      if (selector === '.field-error') return error;
      return controls[/^\[name="([^"]+)"\]$/.exec(selector)[1]];
    },
  };
}

test('edits and validates draft destinations, preserves their order, and closes without applying', async () => {
  const ids = ['status', 'save', 'close', 'add-destination', 'destination-list', 'destination-row', 'version', 'form'];
  const elements = new Map(ids.map((id) => [id, control()]));
  elements.get('destination-row').content = { firstElementChild: { cloneNode: destinationRow } };
  const original = [
    { id: 'note', title: 'noteで記事作成', url: 'https://note.com/notes/new', tableFormat: 'code-block', visible: true },
    { id: 'civitai', title: 'Civitaiで記事作成', url: 'https://civitai.com/articles/create', tableFormat: 'html-table', visible: false },
  ];
  const saved = [];
  const closedTabs = [];
  let tab = { id: 42 };
  globalThis.document = { getElementById: (id) => elements.get(id) };
  globalThis.chrome = {
    runtime: {
      getManifest: () => ({ version: '0.1.1' }),
      async sendMessage(request) {
        if (request.type === 'get-settings') return { settings: { destinations: original } };
        assert.equal(request.type, 'save-destinations');
        saved.push(request.destinations);
        return { ok: true };
      },
    },
    tabs: { getCurrent: async () => tab, remove: async (id) => { closedTabs.push(id); } },
  };

  await import('../dist/edge/options.js');
  const rows = () => elements.get('destination-list').children;
  const click = (id) => elements.get(id).handlers.get('click')();
  const submit = () => elements.get('form').handlers.get('submit')({ preventDefault() {} });
  assert.equal(elements.get('version').textContent, '0.1.1');
  assert.equal(rows()[0].controls.up.disabled, true);
  assert.equal(rows()[1].controls.down.disabled, true);
  await click('add-destination');
  assert.equal(rows().length, 3);
  assert.equal(rows()[2].controls.title.focused, true);
  rows()[2].controls.title.value = 'Custom';
  rows()[2].controls.url.value = 'javascript:alert(1)';
  await submit();
  assert.equal(saved.length, 0);
  assert.equal(rows()[2].error.hidden, false);
  assert.match(rows()[2].error.textContent, /URL/);

  rows()[2].controls.title.value = ' Custom ';
  rows()[2].controls.url.value = ' https://example.org/create?q=1#edit ';
  rows()[2].controls.tableFormat.value = 'html-table';
  rows()[1].controls.visible.checked = true;
  rows()[2].controls.up.handlers.get('click')();
  rows()[0].controls.remove.handlers.get('click')();
  assert.deepEqual(rows().map(({ controls }) => controls.title.value), [' Custom ', original[1].title]);
  await submit();
  assert.match(saved[0][0].id, /^[\da-f-]{36}$/);
  assert.deepEqual(saved[0], [
    { id: saved[0][0].id, title: 'Custom', url: 'https://example.org/create?q=1#edit', tableFormat: 'html-table', visible: true },
    { ...original[1], visible: true },
  ]);
  assert.equal(elements.get('status').textContent, '設定を適用しました。');

  rows()[0].controls.title.value = 'unapplied';
  await click('close');
  assert.deepEqual(closedTabs, [42]);
  assert.equal(saved.length, 1);
  tab = undefined;
  await click('close');
  assert.deepEqual(closedTabs, [42]);
  assert.match(elements.get('status').textContent, /閉じられません/);
});
