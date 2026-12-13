// SPDX-License-Identifier: GPL-3.0-only
import { marked } from './vendor/marked.esm.js';

const escape = (input) => String(input).replace(/[&<>"']/g, (symbol) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[symbol]);

function safeUrl(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url : null;
}

function removeChatGptSource(url) {
  if (!url.searchParams.getAll('utm_source').includes('chatgpt.com')) return false;
  // Keep the original encoding and order of parameters that stay in the URL.
  const remaining = url.search.slice(1).split('&').filter((part) =>
    part && new URLSearchParams(`?${part}`).get('utm_source') !== 'chatgpt.com');
  url.search = remaining.length ? `?${remaining.join('&')}` : '';
  return true;
}

function updateUrlLabel(label, originalHref, url) {
  const candidate = /^www\./i.test(label.plain) ? `${url.protocol}//${label.plain}` : label.plain;
  if (!URL.canParse(candidate) || new URL(candidate).href !== originalHref) return label;
  const fragment = label.plain.indexOf('#');
  const plain = label.plain.slice(0, label.plain.indexOf('?')) + url.search + (fragment < 0 ? '' : label.plain.slice(fragment));
  const previous = escape(label.plain);
  const escaped = escape(plain);
  return { plain, html: label.html.includes(previous) ? label.html.replace(previous, () => escaped) : escaped };
}

const asText = (plain) => ({ plain, html: escape(plain) });
const wrap = (tag, value) => ({ plain: value.plain, html: `<${tag}>${value.html}</${tag}>` });

const named = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', '\u00a0']]);

function textEntities(value) {
  return value.replace(/&(#(?:x[0-9a-f]{1,6}|[0-9]{1,7})|[a-z]+);/gi, (entity, name) => {
    if (!name.startsWith('#')) return named.get(name) ?? entity;
    const hexadecimal = name[1]?.toLowerCase() === 'x';
    const number = Number.parseInt(name.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
    return number > 0 && number <= 0x10ffff && (number < 0xd800 || number > 0xdfff) ? String.fromCodePoint(number) : '\ufffd';
  });
}

function combine(values, separator = '') {
  return { html: values.map((value) => value.html).join(''), plain: values.map((value) => value.plain).join(separator) };
}

export function convertMarkdown(source, { tableFormat = 'code-block' } = {}) {
  const warnings = new Set();

  function inline(token) {
    const children = () => combine((token.tokens ?? []).map(inline));
    switch (token.type) {
      case 'strong': return wrap('strong', children());
      case 'em': return wrap('em', children());
      case 'del': return wrap('s', children());
      case 'codespan': return wrap('code', asText(token.text));
      case 'br': return { html: '<br>', plain: '\n' };
      case 'escape': return asText(token.text);
      case 'text': return token.tokens ? children() : asText(textEntities(token.text));
      case 'link': {
        const label = token.tokens ? children() : asText(token.text);
        const url = safeUrl(token.autolink ? token.href : textEntities(token.href));
        if (url) {
          const originalHref = url.href;
          const display = removeChatGptSource(url) ? updateUrlLabel(label, originalHref, url) : label;
          return { html: `<a href="${escape(url.href)}">${display.html}</a>`, plain: display.plain };
        }
        warnings.add('相対リンクや許可されていないリンクを文字列で残しました。');
        return asText(`${label.plain} (${token.href})`);
      }
      case 'image':
        warnings.add('画像の代替テキストとURLを残しました。');
        return asText(`${token.text ? `${token.text} ` : ''}(${token.href})`);
      case 'html':
        warnings.add('生HTMLを文字列として表示しています。');
        return asText(token.raw);
      default: return asText(token.raw ?? token.text ?? '');
    }
  }

  function blocks(tokens) {
    return combine(tokens.filter((token) => token.type !== 'space' && token.type !== 'def').map(block), '\n\n');
  }

  function tableRow(cells, tag) {
    const contents = cells.map((cell) => {
      const alignment = ['left', 'center', 'right'].includes(cell.align) ? ` style="text-align: ${cell.align}"` : '';
      return `<${tag}${alignment}>${combine(cell.tokens.map(inline)).html}</${tag}>`;
    });
    return `<tr>${contents.join('')}</tr>`;
  }

  function block(token) {
    const children = () => combine((token.tokens ?? []).map(inline));
    switch (token.type) {
      case 'heading': return wrap(token.depth <= 2 ? 'h2' : 'h3', children());
      case 'paragraph':
      case 'text': return wrap('p', token.tokens ? children() : asText(token.text));
      case 'blockquote': {
        const quoted = wrap('blockquote', blocks(token.tokens));
        return { ...quoted, plain: quoted.plain.split('\n').map((line) => `> ${line}`).join('\n') };
      }
      case 'list': {
        const tag = token.ordered ? 'ol' : 'ul';
        const start = token.ordered ? Number(token.start) : 1;
        const items = token.items.map((item) => {
          const parsed = blocks(item.tokens);
          const marker = item.task ? (item.checked ? '[x] ' : '[ ] ') : '';
          return { html: `<li>${marker}${parsed.html}</li>`, plain: marker + parsed.plain };
        });
        const offset = Number.isSafeInteger(start) ? start : 1;
        return {
          html: `<${tag}${token.ordered && offset !== 1 ? ` start="${offset}"` : ''}>${combine(items).html}</${tag}>`,
          plain: items.map(({ plain }, index) => {
            const prefix = token.ordered ? `${offset + index}. ` : '- ';
            return prefix + plain.replace(/\n/g, '\n' + ' '.repeat(prefix.length));
          }).join('\n'),
        };
      }
      case 'table': {
        const plain = token.raw.replace(/\n+$/, '');
        if (tableFormat !== 'html-table') return wrap('pre', wrap('code', asText(plain)));
        const header = tableRow(token.header, 'th');
        const rows = token.rows.map((row) => tableRow(row, 'td')).join('');
        return { plain, html: `<table><thead>${header}</thead><tbody>${rows}</tbody></table>` };
      }
      case 'code': return wrap('pre', wrap('code', asText(token.text)));
      case 'hr': return { html: '<hr>', plain: '---' };
      case 'html': return wrap('p', inline(token));
      default: return wrap('p', asText(token.raw ?? ''));
    }
  }

  const formatted = blocks(marked.lexer(source, { gfm: true, breaks: false }));
  return { html: formatted.html, plainText: formatted.plain, warnings: [...warnings] };
}
