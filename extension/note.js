// SPDX-License-Identifier: GPL-3.0-only
export const articleUrl = 'https://note.com/notes/new';
export const editorOrigin = 'https://editor.note.com';

export function noteDestination(value) {
  if (!value || !URL.canParse(value)) return 'other';
  const url = new URL(value);
  const redirect = url.searchParams.getAll('redirectPath');
  if (url.origin === 'https://note.com' && (url.pathname === '/notes/new' || url.pathname === '/notes/new/')) return 'starting';
  if (url.origin === 'https://note.com' && url.pathname === '/login' && redirect.length === 1 && redirect[0] === '/notes/new') return 'login';
  if (url.origin === editorOrigin && /^\/new\/?$/.test(url.pathname)) return 'starting';
  if (url.origin === editorOrigin && /^\/notes\/n[a-f0-9]+\/edit\/$/.test(url.pathname)) return 'editor';
  return 'other';
}

// Serialized by scripting.executeScript, so this function is self-contained.
export function noteBody(expectedUrl, html, plainText) {
  if (window.top !== window || location.href !== expectedUrl || location.origin !== 'https://editor.note.com') return 'changed';
  const initial = performance.getEntriesByType('navigation')[0]?.name;
  if (!initial || !URL.canParse(initial) || new URL(initial).origin !== location.origin || !/^\/new\/?$/.test(new URL(initial).pathname)) return 'changed';

  const bodies = document.querySelectorAll('div.ProseMirror.note-common-styles__textnote-body[contenteditable="true"][role="textbox"]');
  const titles = document.querySelectorAll('textarea[placeholder="記事タイトル"]');
  if (bodies.length !== 1 || titles.length !== 1) return 'waiting';
  const editor = bodies[0];
  if (titles[0].value || editor.textContent.trim() || editor.querySelector('img, video, audio, iframe, table, hr') ||
      editor.children.length > 1 || (editor.firstElementChild && editor.firstElementChild.tagName !== 'P')) return 'occupied';
  if (html === undefined) return 'ready';

  const comparable = (value) => value.replace(/[\s\u200B\uFEFF]/gu, '');
  const expected = document.createElement('template');
  expected.innerHTML = html;
  const data = new DataTransfer();
  data.setData('text/html', html);
  data.setData('text/plain', plainText);
  editor.focus();
  editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
  if (location.href !== expectedUrl || !editor.isConnected) return 'partial';
  const actual = comparable(editor.textContent);
  if (actual && actual === comparable(expected.content.textContent)) return 'completed';
  if (!actual && expected.content.querySelector('hr') && editor.querySelector('hr')) return 'completed';
  return editor.textContent || editor.querySelector('hr, pre, blockquote') ? 'partial' : 'rejected';
}
