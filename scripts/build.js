// SPDX-License-Identifier: GPL-3.0-only
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const source = new URL('extension/', root);
const manifest = JSON.parse(await readFile(new URL('manifest.json', source), 'utf8'));
const defaultMessages = JSON.parse(await readFile(new URL(`_locales/${manifest.default_locale}/messages.json`, source), 'utf8'));
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const marked = JSON.parse(await readFile(new URL('node_modules/marked/package.json', root), 'utf8'));
if (manifest.version !== pkg.version || pkg.license !== 'GPL-3.0-only' ||
    marked.version !== pkg.dependencies.marked || marked.license !== 'MIT' ||
    Object.keys(marked.dependencies ?? {}).length) throw new Error('配布メタデータが設計と一致しません。');
const license = (await readFile(new URL('LICENSE', root), 'utf8')).replace(/\r\n/g, '\n');

const ico = await readFile(new URL('icons/app.ico', root));
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
if (ico.length < 6 || ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) throw new Error('アイコンがICO形式ではありません。');
const count = ico.readUInt16LE(4);
const directoryEnd = 6 + count * 16;
if (ico.length < directoryEnd) throw new Error('ICOの一覧が途中で切れています。');

const frames = new Map();
for (let entry = 6; entry < directoryEnd; entry += 16) {
  const size = ico[entry] || 256;
  const height = ico[entry + 1] || 256;
  const length = ico.readUInt32LE(entry + 8);
  const offset = ico.readUInt32LE(entry + 12);
  if (offset < directoryEnd || offset + length > ico.length) throw new Error('ICOで指定された画像の範囲が不正です。');
  const image = ico.subarray(offset, offset + length);
  if (size === height && image.length >= 24 && image.subarray(0, 8).equals(pngSignature) &&
      image.toString('ascii', 12, 16) === 'IHDR' && image.readUInt32BE(16) === size && image.readUInt32BE(20) === size) {
    frames.set(size, image);
  }
}
if (![16, 32, 48, 128].every((size) => frames.has(size))) throw new Error('ICOに16・32・48・128pxのPNGが必要です。');

const iconPath = (size) => `icons/icon${size}.png`;
const icons = Object.fromEntries([...frames.keys()].map((size) => [size, iconPath(size)]));
const action = { ...manifest.action, default_icon: { 16: icons[16], 32: icons[32] } };
const shared = { ...manifest, icons, action };
const minimumFirefox = '153.0';
const firefox = {
  ...shared,
  background: { scripts: ['worker.js'], type: 'module' },
  browser_specific_settings: {
    gecko: {
      id: 'copypastenote@ruminar',
      strict_min_version: minimumFirefox,
      data_collection_permissions: { required: ['none'] },
    },
    gecko_android: { strict_min_version: minimumFirefox },
  },
};

const dist = join(await realpath(fileURLToPath(root)), 'dist');
await mkdir(dist, { recursive: true });
if (await realpath(dist) !== dist) throw new Error('配布先が作業ツリーの外を参照しています。');

async function removeBuild(path) {
  const entry = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!entry) return;
  if (dirname(path) !== dist || !entry.isDirectory() || await realpath(path) !== path) {
    throw new Error(`配布先が安全なディレクトリではありません。 ${path}`);
  }
  await rm(path, { recursive: true });
}

async function build(browser, metadata) {
  const output = join(dist, browser);
  const staging = await mkdtemp(join(dist, `.${browser}-`));
  try {
    const vendor = join(staging, 'vendor');
    await mkdir(vendor);
    await mkdir(join(staging, 'icons'));
    await cp(source, staging, { recursive: true, filter: (path) => !path.endsWith('manifest.json') });
    await Promise.all([
      writeFile(join(staging, 'manifest.json'), `${JSON.stringify(metadata, null, 2)}\n`),
      writeFile(join(staging, 'LICENSE'), license),
      cp(new URL('node_modules/marked/LICENSE', root), join(vendor, 'marked-LICENSE.txt')),
      cp(new URL('node_modules/marked/lib/marked.esm.js', root), join(vendor, 'marked.esm.js')),
      ...[...frames].map(([size, frame]) => writeFile(join(staging, iconPath(size)), frame)),
    ]);
    await removeBuild(output);
    await rename(staging, output);
  } finally {
    await removeBuild(staging);
  }
  console.log(`${defaultMessages.extensionName.message} ${metadata.version}: dist/${browser}`);
}

await Promise.all([build('chrome', shared), build('edge', shared), build('firefox', firefox)]);
