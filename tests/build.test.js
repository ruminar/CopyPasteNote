// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const metadata = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

test('omits version_name from Firefox and declares the Android minimum version', async () => {
  const [edge, firefox, pkg] = await Promise.all([
    metadata('../dist/edge/manifest.json'), metadata('../dist/firefox/manifest.json'), metadata('../package.json'),
  ]);
  assert.equal(firefox.version, pkg.version);
  assert.equal(edge.version, pkg.version);
  assert.ok(!Object.hasOwn(firefox, 'version_name'));
  assert.equal(edge.version_name, `${pkg.version} Edge検証版`);
  assert.equal(firefox.browser_specific_settings.gecko_android.strict_min_version,
    firefox.browser_specific_settings.gecko.strict_min_version);
});
