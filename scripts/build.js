// SPDX-License-Identifier: GPL-3.0-only
import { cp, mkdir, readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const output = new URL('dist/edge/', root);
const vendor = new URL('vendor/', output);
const source = new URL('extension/', root);
const manifest = JSON.parse(await readFile(new URL('manifest.json', source), 'utf8'));
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const marked = JSON.parse(await readFile(new URL('node_modules/marked/package.json', root), 'utf8'));
if (manifest.version !== pkg.version || marked.version !== pkg.dependencies.marked || marked.license !== 'MIT' ||
    Object.keys(marked.dependencies ?? {}).length) throw new Error('配布メタデータが設計と一致しません。');

await mkdir(vendor, { recursive: true });
await cp(source, output, { recursive: true });
await cp(new URL('LICENSE', root), new URL('LICENSE', output));
await cp(new URL('node_modules/marked/LICENSE', root), new URL('marked-LICENSE.txt', vendor));
await cp(new URL('node_modules/marked/lib/marked.esm.js', root), new URL('marked.esm.js', vendor));
console.log('Edge 検証版: dist/edge');
