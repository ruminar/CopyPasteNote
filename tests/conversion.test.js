// SPDX-License-Identifier: GPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertMarkdown } from '../dist/edge/markdown.js';
import { matchesUrl, normalizeSettings, passesTrigger } from '../dist/edge/settings.js';
import { noteBody, noteDestination } from '../dist/edge/note.js';

test('defaults the create-note button to visible, including for existing settings', () => {
  assert.equal(normalizeSettings().showCreateNoteButton, true);
  const existing = { schemaVersion: 1, monitorEnabled: true, targetUrls: ['https://chatgpt.com/c/trial'] };
  assert.equal(normalizeSettings(existing).showCreateNoteButton, true);
  assert.equal(normalizeSettings({ ...existing, showCreateNoteButton: false }).showCreateNoteButton, false);
});

test('defaults the table copy format for old settings and validates explicit formats', () => {
  assert.equal(normalizeSettings({ schemaVersion: 1 }).copyTableFormat, 'code-block');
  assert.equal(normalizeSettings({ copyTableFormat: 'html-table' }).copyTableFormat, 'html-table');
  assert.throws(() => normalizeSettings({ copyTableFormat: 'arbitrary' }), /表の出力形式/);
});

test('converts inline and block markup while preserving the original tables and code', () => {
  const table = '| a | b |\n| --- | :---: |\n| A \\| B | <b> |';
  const second = '| a |\n| --- |\n| b |';
  const source = `# Heading\n\n**太字**・*斜体*・~~取り消し~~  \n[リンク](https://example.org/)。\n\n${table}\n\n> 引用\n\n3. first\n4. second\n\n\`\`\`markdown\n${second}\n\`\`\`\n\n${second}\n\n---`;
  const converted = convertMarkdown(source);
  assert.match(converted.html, /^<h2>Heading<\/h2><p><strong>太字<\/strong>・<em>斜体<\/em>・<s>取り消し<\/s><br>/);
  assert.match(converted.html, /href="https:\/\/example.org\/"/);
  assert.ok(converted.html.includes(`<pre><code>${table.replace('<b>', '&lt;b&gt;')}</code></pre>`));
  assert.match(converted.html, /<blockquote><p>引用<\/p><\/blockquote><ol start="3">/);
  assert.equal(converted.html.split('<pre><code>').length - 1, 3);
  assert.ok(converted.plainText.includes(table));
  assert.ok(converted.plainText.includes('3. first\n4. second'));
  assert.ok(converted.plainText.endsWith('---'));
});

test('renders semantic HTML tables in copy mode and retains the Markdown table in plain text', () => {
  const table = '| Name | Value |\n| --- | ---: |\n| **Bold** | A \\| B |\n| [link](javascript:alert%281%29) | <img src="https://example.org/image.png"> |';
  const converted = convertMarkdown(`Before\n\n${table}\n\nAfter`, { tableFormat: 'html-table' });
  assert.ok(converted.html.startsWith('<p>Before</p><table><thead><tr><th>Name</th><th style="text-align: right">Value</th></tr></thead><tbody>'));
  assert.match(converted.html, /<tr><td><strong>Bold<\/strong><\/td><td style="text-align: right">A \| B<\/td><\/tr>/);
  assert.match(converted.html, /&lt;img src=/);
  assert.doesNotMatch(converted.html, /<img|href="javascript:/);
  assert.ok(converted.html.endsWith('</tbody></table><p>After</p>'));
  assert.equal(converted.plainText, `Before\n\n${table}\n\nAfter`);
  assert.doesNotMatch(convertMarkdown(`\`\`\`markdown\n${table}\n\`\`\``, { tableFormat: 'html-table' }).html, /<table>/);
});

test('escapes raw HTML, blocks media and executable links, and preserves readable text', () => {
  const source = 'A &amp; B &#x1f642;\n\n<img src="https://example.org/p" onerror="alert(1)">\n\n' +
    '![見本](https://example.org/image.png) [危険](javascript:alert%281%29) [相対](/foo)';
  const { html, plainText, warnings } = convertMarkdown(source);
  assert.match(html, /^<p>A &amp; B 🙂<\/p>/u);
  assert.ok(!html.includes('<img') && !html.includes('href='));
  assert.ok(html.includes('&lt;img'));
  assert.match(plainText, /見本 \(https:\/\/example.org\/image.png\)/);
  assert.equal(warnings.length, 3);
});

test('removes only the matching ChatGPT query parameters and preserves raw encoding, order, and fragments', () => {
  const raw = 'https://example.org/path?x=a%20b&utm_source=chatgpt.com&x=z%7e&utm_medium=email&utm_source=other&flag&utm_source=chatgpt%2Ecom#part%20two';
  const kept = 'https://example.org/path?x=a%20b&amp;x=z%7e&amp;utm_medium=email&amp;utm_source=other&amp;flag#part%20two';
  assert.deepEqual(convertMarkdown(`[資料](${raw})`), { html: `<p><a href="${kept}">資料</a></p>`, plainText: '資料', warnings: [] });

  const other = 'https://example.org/path?utm_source=chatgpt.com.evil&UTM_SOURCE=chatgpt.com&q=utm_source%3Dchatgpt.com';
  assert.match(convertMarkdown(`[資料](${other})`).html, /utm_source=chatgpt\.com\.evil&amp;UTM_SOURCE=chatgpt\.com&amp;q=utm_source%3Dchatgpt\.com/);
  const adjacent = convertMarkdown('[資料](https://example.org/path?utm_source=chatgpt.com&&?utm_source=chatgpt.com&&last=1&)');
  assert.match(adjacent.html, /href="https:\/\/example.org\/path\?\?utm_source=chatgpt\.com&amp;last=1"/);
});

test('updates URL labels and plain text while retaining link text formatting and URL fragments', () => {
  const raw = 'https://example.org/p?utm_source=chatgpt.com&keep=ok#utm_source=chatgpt.com';
  const expected = 'https://example.org/p?keep=ok#utm_source=chatgpt.com';
  assert.equal(convertMarkdown(`<${raw}>`).plainText, expected);
  assert.equal(convertMarkdown(`[**${raw}**](${raw})`).html, `<p><a href="${expected}"><strong>${expected}</strong></a></p>`);
  assert.equal(convertMarkdown(`[${raw.replace('&', '&amp;')}](${raw.replace('&', '&amp;')})`).plainText, expected);

  assert.deepEqual(convertMarkdown('<https://example.org/p?%75tm_source=chatgpt.com#h>'), {
    html: '<p><a href="https://example.org/p#h">https://example.org/p#h</a></p>', plainText: 'https://example.org/p#h', warnings: [],
  });
  assert.equal(convertMarkdown('www.example.org/p?utm_source=chatgpt.com').plainText, 'www.example.org/p');
});

test('drops known ChatGPT citation icons and empty icon paragraphs while retaining surrounding text', () => {
  const favicon = 'https://www.google.com/s2/favicons?domain=https://example.org&sz=32';
  const escaped = String.raw`[image]\(https\://www\.google.com/s2/favicons?domain=https\://example.org\\&sz=32)`;
  const moreEscaped = String.raw`\[image\]\(https\://www\.google.com/s2/favicons?domain=https\://example.org\\&sz=32\)`;
  for (const icon of [`[image](${favicon})`, `![image](${favicon})`, escaped, moreEscaped]) {
    assert.deepEqual(convertMarkdown(`本文です。\n\n${icon}\n\n出典名+2\n\n続きです。`), {
      html: '<p>本文です。</p><p>出典名+2</p><p>続きです。</p>', plainText: '本文です。\n\n出典名+2\n\n続きです。', warnings: [],
    });
    assert.equal(convertMarkdown(`前。${icon}後。`).plainText, '前。後。');
  }
});

test('drops a matching citation badge label and retains the body immediately after it', () => {
  const favicon = 'https://www.google.com/s2/favicons?domain=https://bookwalker.jp&sz=32';
  const escaped = String.raw`[image]\(https\://www\.google.com/s2/favicons?domain=https\://bookwalker.jp\\&sz=32)`;
  const label = '電子書籍ストア | BOOK☆WALKER+2';
  for (const icon of [`[image](${favicon})`, `![image](${favicon})`, escaped]) {
    assert.deepEqual(convertMarkdown(`前の本文。\n\n${icon}\n\n${label}\n**続きの本文**`), {
      html: '<p>前の本文。</p><p><strong>続きの本文</strong></p>',
      plainText: '前の本文。\n\n続きの本文', warnings: [],
    });
    assert.equal(convertMarkdown(`前の本文。${icon}\n${label}\n続きの本文`).plainText, '前の本文。\n続きの本文');
    assert.equal(convertMarkdown(`前の本文。\n${icon}\n${label}\n続きの本文`).plainText, '前の本文。\n続きの本文');
    assert.equal(convertMarkdown(`${icon}  \n${label}  \n続きの本文`).plainText, '続きの本文');
    assert.equal(convertMarkdown(`${icon} ${label}\n\n続きの本文`).html, '<p>続きの本文</p>');
  }
});

test('drops a counted citation label with a Katakana name while keeping the table and following body', () => {
  const table = '| 名前 | 備考 |\n| --- | --- |\n| 候補A | 一致なし |\n| 候補B | 一致なし |';
  const icon = String.raw`[image]\(https\://www\.google.com/s2/favicons?domain=https\://mamagirl.jp\\&sz=32)`;
  const label = 'mamagirl ママガール+3';
  const source = `${table}\n\n${icon}\n\n${label}\n**続きの本文**`;
  assert.deepEqual(convertMarkdown(source), {
    html: `<pre><code>${table}</code></pre><p><strong>続きの本文</strong></p>`,
    plainText: `${table}\n\n続きの本文`, warnings: [],
  });
  const htmlTable = convertMarkdown(source, { tableFormat: 'html-table' });
  assert.equal(htmlTable.html, '<table><thead><tr><th>名前</th><th>備考</th></tr></thead>' +
    '<tbody><tr><td>候補A</td><td>一致なし</td></tr><tr><td>候補B</td><td>一致なし</td></tr></tbody></table><p><strong>続きの本文</strong></p>');
  assert.equal(htmlTable.plainText, `${table}\n\n続きの本文`);
  assert.equal(convertMarkdown(`${icon.replace('mamagirl.jp', 'example.org')}\n\n${label}`).plainText, label);
  assert.equal(convertMarkdown(`${icon}\n\n${label}を参照した。`).plainText, `${label}を参照した。`);
  assert.equal(convertMarkdown(`${icon}\n\nmamagirl ママガール`).plainText, 'mamagirl ママガール');
});

test('drops the note citation label without a count only next to its icon', () => {
  const icon = String.raw`[image]\(https\://www\.google.com/s2/favicons?domain=https\://note.com\\&sz=32)`;
  const label = 'note（ノート）';
  assert.deepEqual(convertMarkdown(`記事を読んだ。\n\n${icon}\n\n${label}\n\n\n\n続きの本文。`), {
    html: '<p>記事を読んだ。</p><p>続きの本文。</p>', plainText: '記事を読んだ。\n\n続きの本文。', warnings: [],
  });
  assert.equal(convertMarkdown(`${icon}\nnote (ノート)\n**続きの本文**`).html, '<p><strong>続きの本文</strong></p>');
  assert.equal(convertMarkdown(`${label}\n\n続きの本文。`).plainText, `${label}\n\n続きの本文。`);
  assert.equal(convertMarkdown(`${icon.replace('note.com', 'example.org')}\n\n${label}`).plainText, label);
  assert.equal(convertMarkdown(`${icon}\n\nnote（補足）`).plainText, 'note（補足）');
  assert.equal(convertMarkdown(`${icon}\n\n${label}に投稿した。`).plainText, `${label}に投稿した。`);
});

test('drops an isolated citation badge with a standalone label and preserves the following heading', () => {
  const icon = String.raw`[image]\(https\://www\.google.com/s2/favicons?domain=https\://note.com\\&sz=32)`;
  const label = 'Google の AI';
  const heading = 'AI各社が相次いでタスク機能を強化';
  assert.deepEqual(convertMarkdown(`これらを一つの仕組みに統合しておる。\n\n${icon}\n\n${label}\n\n\n\n## **${heading}**`), {
    html: `<p>これらを一つの仕組みに統合しておる。</p><h2><strong>${heading}</strong></h2>`,
    plainText: `これらを一つの仕組みに統合しておる。\n\n${heading}`, warnings: [],
  });
  assert.equal(convertMarkdown(`${icon}\n\nこちらは本文です。\n\n\n## ${heading}`).plainText, `こちらは本文です。\n\n${heading}`);
  assert.equal(convertMarkdown(`${icon}\n\n${label}について解説する。`).plainText, `${label}について解説する。`);
  assert.equal(convertMarkdown(`${icon.replace('note.com', 'example.org')}\n\n${label}`).plainText, label);
  assert.equal(convertMarkdown(`${label}\n\n## ${heading}`).plainText, `${label}\n\n${heading}`);
});

test('uses blank lines to remove unfamiliar citation labels before body text and headings', () => {
  const icon = String.raw`[image]\(https\://www\.google.com/s2/favicons?domain=https\://help.openai.com\\&sz=32)`;
  const label = 'OpenAI Help Center';
  const sourceLink = '出典：[公式ヘルプ](https://help.openai.com/ja-jp/articles/123?utm_source=chatgpt.com)';
  const badge = `${icon}\n\n${label}\n\n\n\n`;
  const source = `${sourceLink}\n\n${badge}さらに、**本文**が続く。\n\n${badge}## 現在の動作状態`;
  assert.deepEqual(convertMarkdown(source), {
    html: '<p>出典：<a href="https://help.openai.com/ja-jp/articles/123">公式ヘルプ</a></p>' +
      '<p>さらに、<strong>本文</strong>が続く。</p><h2>現在の動作状態</h2>',
    plainText: '出典：公式ヘルプ\n\nさらに、本文が続く。\n\n現在の動作状態', warnings: [],
  });

  const padded = `${icon}  \r\n \r\n${label}\r\n \r\n \r\n## 見出し`;
  assert.equal(convertMarkdown(padded).html, '<h2>見出し</h2>');
  assert.equal(convertMarkdown(`${icon}\n\n${label}\n\n## 見出し`).plainText, `${label}\n\n見出し`);
  assert.equal(convertMarkdown(`${icon}\n\n**${label}**\n\n\n## 見出し`).html, `<p><strong>${label}</strong></p><h2>見出し</h2>`);
  assert.equal(convertMarkdown(`\`\`\`markdown\n${badge}続き\n\`\`\``).plainText, `${badge}続き`);
});

test('places unique note citation URLs after each paragraph in first-seen order', () => {
  const href = 'https://note.com/example/n/n123?keep=1&utm_source=chatgpt.com&flag#part';
  const clean = 'https://note.com/example/n/n123?keep=1&flag#part';
  const cleanHtml = clean.replace('&', '&amp;');
  const normal = `[note（ノート）](${href})`;
  const escaped = String.raw`[note（ノート）]\(https\://note.com/example/n/n123?keep=1\\&utm_source=chatgpt.com\\&flag\#part)`;
  const duplicate = '[note（ノート）](https://note.com/example/n/n123?utm_source=chatgpt.com&keep=1&flag#part)';
  const other = normal.replace('#part', '#other');
  for (const badge of [normal, escaped]) {
    assert.deepEqual(convertMarkdown(`**引用のある本文**${badge}${badge}。続き${other}${duplicate}。\n\n次の段落${normal}。`), {
      html: `<p><strong>引用のある本文</strong>。続き。</p><p>${cleanHtml}</p><p>${cleanHtml.replace('#part', '#other')}</p><p>次の段落。</p><p>${cleanHtml}</p>`,
      plainText: `引用のある本文。続き。\n${clean}\n${clean.replace('#part', '#other')}\n\n次の段落。\n${clean}`, warnings: [],
    });
  }
  assert.equal(convertMarkdown(normal + duplicate).html, `<p>${cleanHtml}</p>`);
});

test('retains ordinary links and literal examples of note citations', () => {
  const href = 'https://note.com/example/n/n123';
  const tracked = `${href}?utm_source=chatgpt.com`;
  assert.equal(convertMarkdown(`[note（ノート）](${href})`).html, `<p><a href="${href}">note（ノート）</a></p>`);
  assert.equal(convertMarkdown(`[記事の見出し](${tracked})`).html, `<p><a href="${href}">記事の見出し</a></p>`);
  assert.equal(convertMarkdown(`[note（ノート）](${tracked.replace('note.com', 'example.org')})`).html,
    '<p><a href="https://example.org/example/n/n123">note（ノート）</a></p>');
  const literal = `[note（ノート）](${tracked})`;
  for (const source of [`\`${literal}\``, `\`\`\`markdown\n${literal}\n\`\`\``]) {
    assert.equal(convertMarkdown(source).plainText, literal);
  }
});

test('retains ambiguous citation-like lines and does not skip intervening body text', () => {
  const icon = '[image](https://www.google.com/s2/favicons?domain=bookwalker.jp&sz=32)';
  const label = '電子書籍ストア | BOOK☆WALKER+2';
  const unrelated = '電子書籍ストア | OTHERSTORE+2';
  assert.equal(convertMarkdown(`${icon}\n\n${unrelated}\n続きの本文`).plainText, `${unrelated}\n続きの本文`);
  assert.equal(convertMarkdown(`${icon}\n\n${label} は本文の一部です。`).plainText, `${label} は本文の一部です。`);
  assert.equal(convertMarkdown(`${icon}\n\n${label}**は本文の一部です。**`).plainText, `${label}は本文の一部です。`);
  assert.equal(convertMarkdown(`${icon}\n\n普通の本文\n\n${label}`).plainText, `普通の本文\n\n${label}`);
  assert.equal(convertMarkdown(`${icon}\n\n${label}\n\n${label}`).plainText, label);
  assert.equal(convertMarkdown(`\`\`\`markdown\n${icon}\n${label}\n\`\`\``).plainText, `${icon}\n${label}`);
});

test('drops Gemini citation markers from body text while retaining formatting and punctuation', () => {
  const source = '# 三つのポイント[cite: 3]\n\n' +
    '- **他人の世界まで広げている**のが強いです[cite: 1]。\n' +
    '- 名言は、そのまま記事のキラーフレーズになります[cite: 1][cite: 12]。\n' +
    '- 記事のつかみとしても抜群です[cite: 2]。\n\n' +
    '[cite: 4]\n\nAI活用の好例として説得力が出ますね[cite: 1]。';
  assert.deepEqual(convertMarkdown(source), {
    html: '<h2>三つのポイント</h2><ul><li><p><strong>他人の世界まで広げている</strong>のが強いです。</p></li>' +
      '<li><p>名言は、そのまま記事のキラーフレーズになります。</p></li>' +
      '<li><p>記事のつかみとしても抜群です。</p></li></ul><p>AI活用の好例として説得力が出ますね。</p>',
    plainText: '三つのポイント\n\n- 他人の世界まで広げているのが強いです。\n' +
      '- 名言は、そのまま記事のキラーフレーズになります。\n- 記事のつかみとしても抜群です。\n\nAI活用の好例として説得力が出ますね。',
    warnings: [],
  });
  const multiple = '[cite_start]※ワークフローJSONは英語UI・詳細ドキュメント付き版（`anima_workbench_v1_claude.json`）と日本語版を用意しています[cite: 2, 4][CITE_END]。';
  assert.deepEqual(convertMarkdown(multiple), {
    html: '<p>※ワークフローJSONは英語UI・詳細ドキュメント付き版（<code>anima_workbench_v1_claude.json</code>）と日本語版を用意しています。</p>',
    plainText: '※ワークフローJSONは英語UI・詳細ドキュメント付き版（anima_workbench_v1_claude.json）と日本語版を用意しています。',
    warnings: [],
  });
  assert.equal(convertMarkdown('本文[CITE:\t2 ,4 ]。').plainText, '本文。');
  assert.equal(convertMarkdown('本文[cite:\n2, 4]。').plainText, '本文[cite:\n2, 4]。');
});

test('preserves literal Gemini marker syntax in code, links, and table source', () => {
  const table = '| 見出し |\n| --- |\n| [cite: 8] |';
  const source = '`[cite_start]` `[cite: 2, 4]` \\[cite: 3] [[cite: 4]](https://example.org/) [cite: %d] [cite: 2, x]\n\n' +
    '```text\n[cite: 5]\n```\n\n' + table;
  const result = convertMarkdown(source);
  assert.equal(result.plainText, `[cite_start] [cite: 2, 4] [cite: 3] [cite: 4] [cite: %d] [cite: 2, x]\n\n[cite: 5]\n\n${table}`);
  assert.match(result.html, /<a href="https:\/\/example.org\/">\[cite: 4\]<\/a>/);
  assert.match(convertMarkdown(source, { tableFormat: 'html-table' }).html, /<td><\/td>/);
});

test('closes a fenced code block with a Gemini citation marker on its closing line', () => {
  const tree = '/ComfyUI\n├── /Anima\n└── /Illustrious';
  const source = '#### 1. 推奨フォルダ構成\n構成例です[cite: 4]。\n\n' +
    `\`\`\`text\n${tree}\n\`\`\`[CITE:4, 5][cite_end]\n\n` +
    '`extra_model_paths.yaml` に以下を設定します[cite: 4]。';
  assert.deepEqual(convertMarkdown(source), {
    html: `<h3>1. 推奨フォルダ構成</h3><p>構成例です。</p><pre><code>${tree}</code></pre>` +
      '<p><code>extra_model_paths.yaml</code> に以下を設定します。</p>',
    plainText: `1. 推奨フォルダ構成\n\n構成例です。\n\n${tree}\n\nextra_model_paths.yaml に以下を設定します。`,
    warnings: [],
  });
});

test('repairs only matching closing fences and retains citation markers in code content', () => {
  const literal = '```[cite: 1]\n~~~~[cite: 2]\n````[cite: 3]はコード内の文字列';
  const source = `\`\`\`\`text\n${literal}\n\`\`\`\`\` [cite: 3] [cite: 4]\n\n続きの本文[cite: 8]。`;
  assert.equal(convertMarkdown(source).html, `<pre><code>${literal}</code></pre><p>続きの本文。</p>`);
  const quoted = '> ~~~text\n> [cite_start]\n> ~~~[CITE_END]\n>\n> 引用の本文[cite: 7]。';
  assert.equal(convertMarkdown(quoted).html, '<blockquote><pre><code>[cite_start]</code></pre><p>引用の本文。</p></blockquote>');
});

test('retains other images and links and preserves examples of the icon syntax inside code', () => {
  const favicon = 'https://www.google.com/s2/favicons?domain=https://example.org&sz=32';
  const differentHost = 'https://example.org/s2/favicons?domain=https://example.org&sz=32';
  const badSize = favicon.replace('sz=32', 'sz=16');
  const authored = `[出典アイコン](${favicon})\n\n[image](${differentHost})\n\n![image](${badSize})`;
  const result = convertMarkdown(authored);
  assert.match(result.html, />出典アイコン<\/a>/);
  assert.match(result.html, /href="https:\/\/example.org\/s2\/favicons\?/);
  assert.match(result.plainText, /image \(https:\/\/www.google.com\/s2\/favicons\?[^\n]+&sz=16\)/);
  assert.equal(result.warnings.length, 1);

  const literal = String.raw`[image]\(https\://www\.google.com/s2/favicons?domain=https\://example.org\\&sz=32)`;
  for (const sample of [`\`${literal}\``, `\`\`\`markdown\n${literal}\n\`\`\``]) {
    assert.equal(convertMarkdown(sample).plainText, literal);
  }
});

test('matches configured paths and counts Unicode code points without changing the source', () => {
  const settings = normalizeSettings({ monitorEnabled: true, targetUrls: ['https://chatgpt.com/c/one?x=1', 'https://example.org/posts/*', 'https://chatgpt.com/c/one'], minLength: 3 });
  assert.equal(settings.targetUrls.length, 2);
  for (const url of ['https://chatgpt.com/c/one?q=2#title', 'https://example.org/posts/nested/path']) assert.ok(matchesUrl(url, settings.targetUrls));
  for (const url of ['https://chatgpt.com/c/two', 'https://chatgpt.com.example.org/c/one', 'https://example.org/other']) assert.ok(!matchesUrl(url, settings.targetUrls));
  for (const url of ['http://example.org/x', 'https://*.example.org/x', 'https://editor.note.com/new']) assert.throws(() => normalizeSettings({ targetUrls: [url] }));
  assert.throws(() => normalizeSettings({ monitorEnabled: true }));
  assert.ok(passesTrigger('  あ🙂い  ', true, settings));
  assert.ok(!passesTrigger('あ🙂', true, settings) && !passesTrigger('あ🙂い', null, settings));
});

test('waits for the note header and observes deferred paste without accepting direct or occupied editors', async () => {
  const editorUrl = 'https://editor.note.com/notes/n123abc/edit/';
  assert.equal(noteDestination('https://note.com/login?redirectPath=%2Fnotes%2Fnew'), 'login');
  assert.equal(noteDestination('https://note.com/login?redirectPath=%2Fother'), 'other');
  assert.equal(noteDestination(editorUrl), 'editor');
  assert.equal(noteDestination(editorUrl.slice(0, -1)), 'editor');
  const window = {};
  window.top = window;
  let initial = editorUrl;
  let bodyText = '';
  let input;
  let headerVisible = false;
  let headerVisibleAfterFocus = true;
  let onMutation;
  let pasteCount = 0;
  let losesConstructorClipboardData = false;
  const visibleElement = { getClientRects: () => [{}], closest: () => null };
  const editor = {
    ...visibleElement,
    get textContent() { return bodyText; },
    querySelector: () => null, children: [], isConnected: true, isContentEditable: true,
    focus() { document.activeElement = editor; headerVisible = headerVisibleAfterFocus; },
    dispatchEvent(event) {
      pasteCount++;
      input = event.clipboardData.values;
      queueMicrotask(() => { bodyText = '本文'; onMutation(); });
    },
  };
  class Transfer {
    values = {};
    setData(key, value) { this.values[key] = value; }
  }
  const title = { ...visibleElement, value: '' };
  const saveButton = { ...visibleElement, textContent: '下書き保存', getAttribute: () => null,
    getClientRects: () => headerVisible ? [{}] : [] };
  const document = { querySelectorAll: (selector) => {
    if (selector.startsWith('div.')) return [editor];
    if (selector.startsWith('textarea')) return [title];
    return [saveButton];
  } };
  const execute = new Function('window', 'location', 'performance', 'document', 'DataTransfer', 'ClipboardEvent', 'DOMParser',
    'getComputedStyle', 'MutationObserver',
    'args', `return (${noteBody.toString()})(...args)`);
  const bridge = (...args) => execute(window, new URL(editorUrl), { getEntriesByType: () => [{ name: initial }] }, document,
    Transfer, class {
      constructor(_, options) { this.clipboardData = losesConstructorClipboardData ? undefined : options.clipboardData; }
    }, class {
    parseFromString() { return { body: { textContent: '本文', querySelector: () => null } }; }
  }, () => ({ visibility: 'visible' }), class {
    constructor(callback) { onMutation = callback; }
    observe() {}
    disconnect() { onMutation = null; }
  }, args);
  assert.equal(bridge(editorUrl), 'changed');
  initial = 'https://editor.note.com/new';
  assert.equal(bridge(editorUrl), 'waiting');
  assert.equal(bridge(editorUrl, '<p>本文</p>', '本文'), 'waiting');
  assert.equal(pasteCount, 0);
  headerVisible = true;
  title.value = '既存のタイトル';
  assert.equal(bridge(editorUrl), 'occupied');
  title.value = '';
  assert.equal(bridge(editorUrl), 'ready');
  headerVisibleAfterFocus = false;
  assert.equal(bridge(editorUrl, '<p>本文</p>', '本文'), 'waiting');
  assert.equal(pasteCount, 0);
  headerVisible = headerVisibleAfterFocus = true;
  assert.equal(await bridge(editorUrl, '<p>本文</p>', '本文'), 'completed');
  assert.deepEqual(input, { 'text/html': '<p>本文</p>', 'text/plain': '本文' });
  assert.equal(bridge(editorUrl, '<p>再入力</p>', '再入力'), 'occupied');
  assert.equal(pasteCount, 1);

  losesConstructorClipboardData = true;
  bodyText = '';
  assert.equal(await bridge(editorUrl, '<p>本文</p>', '本文', true), 'completed');
  assert.deepEqual(input, { 'text/html': '<p>本文</p>', 'text/plain': '本文' });
  assert.equal(pasteCount, 2);
});
