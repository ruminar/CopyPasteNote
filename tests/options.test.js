// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('closes the settings tab using its own ID without applying settings', async () => {
  const elements = new Map();
  const closedTabs = [];
  let tab = { id: 42 };
  globalThis.document = {
    getElementById(id) {
      if (!elements.has(id)) {
        const handlers = new Map();
        elements.set(id, { handlers, addEventListener(type, handler) { handlers.set(type, handler); }, replaceChildren() {} });
      }
      return elements.get(id);
    },
  };
  globalThis.chrome = {
    storage: { local: { get: async () => ({}) } },
    runtime: { getManifest: () => ({ version: '0.1.0' }), getPlatformInfo: async () => ({ os: 'win' }) },
    permissions: { onAdded: { addListener() {} }, onRemoved: { addListener() {} } },
    tabs: { getCurrent: async () => tab, remove: async (id) => { closedTabs.push(id); } },
  };

  await import('../dist/edge/options.js');
  const close = elements.get('close').handlers.get('click');
  await close();
  assert.deepEqual(closedTabs, [42]);
  tab = undefined;
  await close();
  assert.deepEqual(closedTabs, [42]);
  assert.match(elements.get('status').textContent, /閉じられません/);
});
