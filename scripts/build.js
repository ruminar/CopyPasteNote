// SPDX-License-Identifier: GPL-3.0-only
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const source = new URL('extension/', root);
const manifest = JSON.parse(await readFile(new URL('manifest.json', source), 'utf8'));
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const marked = JSON.parse(await readFile(new URL('node_modules/marked/package.json', root), 'utf8'));
if (manifest.version !== pkg.version || marked.version !== pkg.dependencies.marked || marked.license !== 'MIT' ||
    Object.keys(marked.dependencies ?? {}).length) throw new Error('配布メタデータが設計と一致しません。');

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
const chromium = { ...shared, version_name: `${manifest.version} Edge検証版` };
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

async function build(browser, metadata) {
  const output = new URL(`dist/${browser}/`, root);
  const vendor = new URL('vendor/', output);
  await mkdir(vendor, { recursive: true });
  await mkdir(new URL('icons/', output), { recursive: true });
  await cp(source, output, { recursive: true, filter: (path) => !path.endsWith('manifest.json') });
  await Promise.all([
    writeFile(new URL('manifest.json', output), `${JSON.stringify(metadata, null, 2)}\n`),
    cp(new URL('LICENSE', root), new URL('LICENSE', output)),
    cp(new URL('node_modules/marked/LICENSE', root), new URL('marked-LICENSE.txt', vendor)),
    cp(new URL('node_modules/marked/lib/marked.esm.js', root), new URL('marked.esm.js', vendor)),
    ...[...frames].map(([size, image]) => writeFile(new URL(iconPath(size), output), image)),
  ]);
  console.log(`${metadata.name} ${metadata.version}: dist/${browser}`);
}

await Promise.all([build('edge', chromium), build('firefox', firefox)]);
