// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { locales } from './i18n-fixture.js';

const read = (path) => readFile(new URL(path, import.meta.url));
const metadata = async (path) => JSON.parse(await read(path));

test('builds Chrome, Edge, and Firefox with matching versions and only storage permission', async () => {
  const pkg = await metadata('../package.json');
  const lock = await metadata('../package-lock.json');
  assert.equal(pkg.version, '0.1.1');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(pkg.license, 'GPL-3.0-only');
  assert.equal(lock.packages[''].license, pkg.license);

  for (const browser of ['chrome', 'edge', 'firefox']) {
    const manifest = await metadata(`../dist/${browser}/manifest.json`);
    assert.equal(manifest.version, pkg.version);
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.default_locale, 'en');
    assert.equal(manifest.name, '__MSG_extensionName__');
    assert.equal(manifest.description, '__MSG_extensionDescription__');
    assert.equal(manifest.action.default_title, '__MSG_actionTitle__');
    assert.deepEqual(manifest.permissions, ['storage']);
    for (const key of ['optional_permissions', 'host_permissions', 'optional_host_permissions',
      'content_scripts', 'externally_connectable', 'version_name']) {
      assert.equal(Object.hasOwn(manifest, key), false, `${browser}: ${key}`);
    }
    assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
    if (browser === 'firefox') {
      assert.deepEqual(manifest.background, { scripts: ['worker.js'], type: 'module' });
      assert.deepEqual(manifest.browser_specific_settings, {
        gecko: {
          id: 'copypastenote@ruminar', strict_min_version: '153.0',
          data_collection_permissions: { required: ['none'] },
        },
        gecko_android: { strict_min_version: '153.0' },
      });
    } else {
      assert.deepEqual(manifest.background, { service_worker: 'worker.js', type: 'module' });
      assert.equal(Object.hasOwn(manifest, 'browser_specific_settings'), false);
    }
    for (const [size, path] of Object.entries(manifest.icons)) {
      const icon = await read(`../dist/${browser}/${path}`);
      assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(icon.readUInt32BE(16), Number(size));
      assert.equal(icon.readUInt32BE(20), Number(size));
    }
    for (const [size, path] of Object.entries(manifest.action.default_icon)) {
      assert.equal(path, manifest.icons[size]);
    }
  }
});

test('includes only runtime files and the original license notices in each build', async () => {
  const marked = await read('../node_modules/marked/lib/marked.esm.js');
  const notice = await read('../node_modules/marked/LICENSE');
  const expected = [
    'LICENSE', 'converter.html', 'converter.js', 'i18n.js', 'manifest.json', 'markdown.js',
    'options.html', 'options.js', 'settings.js', 'ui.css', 'worker.js',
    'vendor/marked-LICENSE.txt', 'vendor/marked.esm.js',
    ...[16, 24, 32, 48, 64, 128, 256].map((size) => `icons/icon${size}.png`),
    ...locales.map((locale) => `_locales/${locale}/messages.json`),
  ].sort();

  for (const browser of ['chrome', 'edge', 'firefox']) {
    const dir = `../dist/${browser}/`;
    const root = fileURLToPath(new URL(dir, import.meta.url));
    const files = await readdir(root, { recursive: true, withFileTypes: true });
    const paths = files.filter((entry) => !entry.isDirectory()).map((entry) =>
      relative(root, join(entry.parentPath ?? entry.path, entry.name)).split(sep).join('/'));
    assert.deepEqual(paths.sort(), expected);
    const license = await read(`${dir}LICENSE`);
    assert.equal(createHash('sha256').update(license).digest('hex'),
      '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986');
    assert.deepEqual(await read(`${dir}vendor/marked-LICENSE.txt`), notice);
    assert.deepEqual(await read(`${dir}vendor/marked.esm.js`), marked);
    for (const locale of locales) {
      const path = `_locales/${locale}/messages.json`;
      assert.deepEqual(await read(`${dir}${path}`), await read(`../extension/${path}`), `${browser}: ${locale}`);
    }
  }
});
