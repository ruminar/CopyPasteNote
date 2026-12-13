'use strict';

const sampleTable = '| 項目 | 内容 |\n| --- | --- |\n| 検証 | ペースト |';
const sampleHtml = `<h2>転送試験の大見出し</h2><h3>小見出し</h3>
<p>段落の<strong>太字</strong>と<em>斜体</em>と<s>取り消し線</s>。<a href="https://example.com/">リンク</a>と<code>inline()</code>。</p>
<blockquote><p>引用の試験文</p></blockquote>
<ul><li>箇条書き</li><li>二つ目</li></ul><ol start="3"><li>番号付き項目</li></ol>
<pre><code>first()\nsecond()</code></pre><hr><p>表の前</p><pre><code>${sampleTable}</code></pre><p>表の後</p>`;
const samplePlain = `転送試験の大見出し\n小見出し\n\n段落の太字と斜体と取り消し線。リンクとinline()。\n\n引用の試験文\n\n- 箇条書き\n- 二つ目\n3. 番号付き項目\n\nfirst()\nsecond()\n\n表の前\n${sampleTable}\n表の後`;
