// SPDX-License-Identifier: GPL-3.0-only
import { Marked, Tokenizer } from './vendor/marked.esm.js';

const escape = (input) => String(input).replace(/[&<>"']/g, (symbol) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[symbol]);

function safeUrl(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url : null;
}

function isCitationIconUrl(url) {
  return url?.origin === 'https://www.google.com' && url.pathname === '/s2/favicons' &&
    !url.username && !url.password && !url.hash && !!url.searchParams.get('domain')?.trim() &&
    url.searchParams.getAll('sz').length === 1 && url.searchParams.get('sz') === '32';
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

function isNoteBadgeName(text) {
  return /^note[ \t]*\(ノート\)$/i.test(text.trim().normalize('NFKC'));
}

function noteCitationUrl(label, href) {
  if (!isNoteBadgeName(label)) return null;
  const url = safeUrl(textEntities(href));
  if (url?.origin !== 'https://note.com' || url.username || url.password ||
      !/^\/[^/]+\/n\/n[a-z0-9]+\/?$/i.test(url.pathname) ||
      !url.searchParams.getAll('utm_source').includes('chatgpt.com')) return null;
  return url;
}

const geminiCitationMarker = /\[(?:cite_(?:start|end)|cite:[ \t]*\d+(?:[ \t]*,[ \t]*\d+)*[ \t]*)\]/gi;
const geminiClosingFence = new RegExp(
  `^ {0,3}(\`{3,}|~{3,})[ \\t]*((?:${geminiCitationMarker.source}[ \\t]*)+)$`,
  `${geminiCitationMarker.flags}m`,
);

const parser = new Marked({
  gfm: true,
  breaks: false,
  tokenizer: {
    fences(source) {
      const code = Tokenizer.prototype.fences.call(this, source);
      if (!code || code.text.search(geminiCitationMarker) === -1) return code;

      const openingFence = /^ {0,3}(`{3,}|~{3,})/.exec(code.raw)[1];
      const bodyStart = code.raw.indexOf('\n') + 1;
      for (const closing of code.raw.slice(bodyStart).matchAll(geminiClosingFence)) {
        const [line, fence, suffix] = closing;
        if (!fence.startsWith(openingFence)) continue;

        const lineEnd = bodyStart + closing.index + line.length;
        // Mask the suffix at the same length so the lexer can consume the original source.
        const corrected = source.slice(0, lineEnd - suffix.length) + ' '.repeat(suffix.length) + source.slice(lineEnd);
        const repaired = Tokenizer.prototype.fences.call(this, corrected);
        return { ...repaired, raw: source.slice(0, repaired.raw.length) };
      }
      return code;
    },
  },
  extensions: [{
    name: 'escapedCitation',
    level: 'inline',
    start(source) { return source.search(/!?\\?\[(?:image|note[ \t]*[（(]ノート[）)])\\?\]\\\(/i); },
    tokenizer(source) {
      const match = /^(!?)\\?\[(image|note[ \t]*[（(]ノート[）)])\\?\]\\\(([^()\s]+?)\\?\)/i.exec(source);
      if (!match) return;
      const [raw, image, label, destination] = match;
      const href = destination.replace(/\\+(?=[.:/?&=#])/g, '');
      if (label === 'image') {
        const url = safeUrl(textEntities(href));
        if (isCitationIconUrl(url)) return { type: 'citationIcon', raw, url };
      }
      if (!image && noteCitationUrl(label, href)) return { type: 'link', raw, text: label, href };
    },
  }],
});

function citationIconUrl(token) {
  if (token.type === 'citationIcon') return token.url;
  if ((token.type !== 'link' && token.type !== 'image') || token.text !== 'image') return null;
  const url = safeUrl(textEntities(token.href));
  return isCitationIconUrl(url) ? url : null;
}

function isSeparatedCitationBadge(iconBlock, iconGap, labelBlock, labelGap) {
  if (iconBlock.type !== 'paragraph' || labelBlock?.type !== 'paragraph' ||
      iconGap?.type !== 'space' || !/(?:\n[ \t]*){2}/.test(iconGap.raw) ||
      labelGap?.type !== 'space' || !/(?:\n[ \t]*){3}/.test(labelGap.raw)) return false;

  const marker = iconBlock.tokens[0];
  if (!marker || marker.raw !== iconBlock.text.trim() || !citationIconUrl(marker)) return false;

  const label = labelBlock.tokens[0];
  if (labelBlock.tokens.length !== 1 || label.type !== 'text') return false;
  const text = textEntities(label.text).trim().normalize('NFKC');
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&|()☆★・_+\t-]{0,79}$/u.test(text) && !text.endsWith('.');
}

function isCitationLabel(line, iconUrl) {
  const [domain, duplicate] = iconUrl.searchParams.getAll('domain');
  if (duplicate !== undefined) return false;
  const site = safeUrl(domain.includes('://') ? domain.trim() : `https://${domain.trim()}`);
  if (!site?.hostname || site.username || site.password) return false;
  const host = site.hostname.replace(/^www\./, '');
  if (host === 'note.com' && isNoteBadgeName(line)) return true;

  const text = line.trim().normalize('NFKC');
  const label = /^(?:[^|]+\|)?([^|]+)\+[1-9]\d*$/.exec(text);
  if (!label) return false;

  const nameParts = label[1].trim().split(/[ \t]+/);
  if (nameParts.length > 1 && /^[ァ-ヺー・]+$/.test(nameParts.at(-1))) nameParts.pop();
  const siteName = nameParts.join(' ');
  if (!/^[a-z0-9 .☆★_-]+$/i.test(siteName)) return false;
  const normalizeName = (name) => name.toLowerCase().replace(/[ .☆★_-]/g, '');
  const name = normalizeName(siteName);
  return name === normalizeName(host) || name === normalizeName(host.split('.')[0]);
}

function citationLabelAt(tokens, start, iconUrl) {
  const leadingBreak = tokens[start].type === 'br' ? tokens[start] : null;
  const index = leadingBreak ? start + 1 : start;
  const token = tokens[index];
  const line = token?.type === 'text' && /^(?:[ \t]*\n)?([^\n]+)(\n|$)/.exec(token.text);
  if (!line || !isCitationLabel(line[1], iconUrl)) return null;

  // A different inline token on this line could be part of the user's text.
  const trailingBreak = line[2] ? null : tokens[index + 1];
  if (trailingBreak && trailingBreak.type !== 'br') return null;
  return {
    rest: token.text.slice(line[0].length),
    next: index + (trailingBreak ? 2 : 1),
    hardBreak: leadingBreak ?? trailingBreak,
  };
}

function combine(values, separator = '') {
  return { html: values.map((value) => value.html).join(''), plain: values.map((value) => value.plain).join(separator) };
}

const markdownEscape = /\\([!-/:-@\[-`{-~])/g;

function markdownUrl(value, originalHref, url, autolink = false) {
  const label = autolink ? value : textEntities(value.replace(markdownEscape, '$1'));
  const updated = updateUrlLabel(asText(label), originalHref, url).plain;
  if (updated === label) return value;
  if (autolink) return updated;

  // Retain Markdown escapes and entities in the path and fragment.
  const delimiters = [...value.matchAll(/\\?[?#]|&(?:#[0-9]+|#x[0-9a-f]+|[a-z]+);/gi)];
  const delimiter = (character) => delimiters.find((match) =>
    textEntities(match[0].replace(markdownEscape, '$1')) === character);
  const query = delimiter('?');
  if (!query) return value;
  const fragment = delimiter('#');
  const search = url.search.replace(/[()|]/g, '\\$&');
  return value.slice(0, query.index) + search + (fragment ? value.slice(fragment.index) : '');
}

function tableLinkMarkdown(token) {
  const { raw, href } = token;
  const url = safeUrl(token.autolink ? href : textEntities(href));
  if (!url) return raw;
  const originalHref = url.href;
  if (!removeChatGptSource(url)) return raw;
  if (token.autolink) return raw.replace(token.text, () => markdownUrl(token.text, originalHref, url, true));

  for (const opener of raw.matchAll(/(?<!\\)\]\([ \t]*<?/g)) {
    const start = opener.index + opener[0].length;
    let end = start;
    for (const char of href) {
      if (raw[end] === '\\' && raw[end + 1] === char) end++;
      if (!raw.startsWith(char, end)) {
        end = -1;
        break;
      }
      end += char.length;
    }
    if (end < 0 || !/^[)\s>]/.test(raw.slice(end))) continue;
    const source = raw.slice(start, end);
    const clean = markdownUrl(source, originalHref, url);
    if (source === clean) continue;

    const label = raw.slice(1, opener.index);
    const visible = label.replace(/^(\*\*|__|\*|_|~~|~)(.*)\1$/, '$2');
    const cleanLabel = label.replace(visible, () => markdownUrl(visible, originalHref, url));
    return '[' + cleanLabel + opener[0] + clean + raw.slice(end);
  }
  return raw;
}

function cleanTableMarkdown(source) {
  if (!source.includes('?') && !source.includes('&')) return source;
  const lexer = new parser.Lexer({ ...parser.defaults, tokenizer: new Tokenizer() });
  function render(tokens) {
    return tokens.map((token) => {
      if (token.type === 'link') return tableLinkMarkdown(token);
      if (['strong', 'em', 'del'].includes(token.type)) {
        const content = token.tokens.map((child) => child.raw).join('');
        const offset = (token.raw.length - content.length) / 2;
        return token.raw.slice(0, offset) + render(token.tokens) + token.raw.slice(offset + content.length);
      }
      return token.raw;
    }).join('');
  }
  // Tokenize each cell independently while keeping the original separators and spacing.
  return source.split(/((?<!\\)(?:\\\\)*\||\n)/).map((part, index) =>
    index % 2 === 0 ? render(lexer.inlineTokens(part)) : part).join('');
}

export function convertMarkdown(source, { tableFormat = 'code-block' } = {}) {
  const warnings = new Set();

  function renderText(text, preserveCitationMarkers = false) {
    return asText(textEntities(preserveCitationMarkers ? text : text.replace(geminiCitationMarker, '')));
  }

  function inlineContent(tokens, preserveCitationMarkers = false) {
    return combine((tokens ?? []).map((token) => inline(token, preserveCitationMarkers)));
  }

  function inline(token, preserveCitationMarkers = false) {
    if (citationIconUrl(token)) return asText('');
    const children = () => inlineContent(token.tokens, preserveCitationMarkers);
    switch (token.type) {
      case 'strong': return wrap('strong', children());
      case 'em': return wrap('em', children());
      case 'del': return wrap('s', children());
      case 'codespan': return wrap('code', asText(token.text));
      case 'br': return { html: '<br>', plain: '\n' };
      case 'escape': return asText(token.text);
      case 'text': return token.tokens ? children() : renderText(token.text, preserveCitationMarkers);
      case 'link': {
        const label = token.tokens ? inlineContent(token.tokens, true) : asText(token.text);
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

  function renderParagraph(tokens, iconUrl) {
    const values = [];
    const citations = new Set();
    let index = 0;
    while (index < tokens.length) {
      const label = iconUrl && citationLabelAt(tokens, index, iconUrl);
      if (label) {
        const previous = values.at(-1);
        if (previous && !previous.plain.endsWith('\n') && (label.rest || label.next < tokens.length)) {
          values.push(label.hardBreak ? inline(label.hardBreak) : asText('\n'));
        }
        if (label.rest) values.push(renderText(label.rest));
        index = label.next;
        iconUrl = null;
        continue;
      }

      const token = tokens[index++];
      iconUrl = citationIconUrl(token);
      if (iconUrl) continue;

      const citation = token.type === 'link' && noteCitationUrl(token.text, token.href);
      if (citation) {
        removeChatGptSource(citation);
        citations.add(citation.href);
      } else {
        values.push(inline(token));
      }
    }
    const body = combine(values);
    const paragraphs = body.html.trim() ? [wrap('p', body)] : [];
    for (const url of citations) paragraphs.push(wrap('p', asText(url)));
    return { content: combine(paragraphs, '\n'), iconUrl };
  }

  function blocks(tokens) {
    const values = [];
    let iconUrl = null;
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (token.type === 'space') continue;
      if (isSeparatedCitationBadge(token, tokens[index + 1], tokens[index + 2], tokens[index + 3])) {
        index += 2;
        iconUrl = null;
        continue;
      }
      if ((token.type === 'paragraph' || token.type === 'text') && token.tokens) {
        const rendered = renderParagraph(token.tokens, iconUrl);
        iconUrl = rendered.iconUrl;
        values.push(rendered.content);
      } else {
        iconUrl = null;
        if (token.type !== 'def') values.push(block(token));
      }
    }
    return combine(values.filter((value) => value.html), '\n\n');
  }

  function tableRow(cells, tag) {
    const contents = cells.map((cell) => {
      const alignment = ['left', 'center', 'right'].includes(cell.align) ? ` style="text-align: ${cell.align}"` : '';
      return `<${tag}${alignment}>${inlineContent(cell.tokens).html}</${tag}>`;
    });
    return `<tr>${contents.join('')}</tr>`;
  }

  function block(token) {
    switch (token.type) {
      case 'heading': return wrap(token.depth <= 2 ? 'h2' : 'h3', inlineContent(token.tokens));
      case 'paragraph':
      case 'text': return token.text.trim() ? wrap('p', asText(token.text)) : asText('');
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
        const plain = cleanTableMarkdown(token.raw.replace(/\n+$/, ''));
        if (tableFormat !== 'html-table') return wrap('pre', wrap('code', asText(plain)));
        const header = tableRow(token.header, 'th');
        const rows = token.rows.map((row) => tableRow(row, 'td')).join('');
        return { plain, html: `<table><thead>${header}</thead><tbody>${rows}</tbody></table>` };
      }
      case 'code': {
        const text = token.text;
        const table = /^ {0,3}(?:`{3,}|~{3,})/.test(token.raw) && text.includes('|') && /[?&]/.test(text) &&
          parser.lexer(text).some(({ type, raw }) => type === 'table' && raw.trim() === text.trim());
        return wrap('pre', wrap('code', asText(table ? cleanTableMarkdown(text) : text)));
      }
      case 'hr': return { html: '<hr>', plain: '---' };
      case 'html': return wrap('p', inline(token));
      default: return wrap('p', asText(token.raw ?? ''));
    }
  }

  const formatted = blocks(parser.lexer(source));
  return { html: formatted.html, plainText: formatted.plain, warnings: [...warnings] };
}
