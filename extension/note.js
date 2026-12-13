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
  if (url.origin === editorOrigin && /^\/notes\/n[a-f0-9]+\/edit\/?$/.test(url.pathname)) return 'editor';
  return 'other';
}

// Serialized by scripting.executeScript, so this function is self-contained.
export function noteBody(expectedUrl, html, plainText, directClipboardData = false) {
  const atDestination = () => window.top === window && location.href === expectedUrl && location.origin === 'https://editor.note.com';
  if (!atDestination()) return 'changed';
  const initial = performance.getEntriesByType('navigation')[0]?.name;
  if (!initial) return 'waiting';
  if (!URL.canParse(initial) || new URL(initial).origin !== location.origin || !/^\/new\/?$/.test(new URL(initial).pathname)) return 'changed';

  const visible = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible' &&
    !element.closest('[inert], [aria-hidden="true"]');
  const label = (text) => /^(下書き保存|下書きを保存|公開設定|公開に進む|公開へ進む)$/.test((text ?? '').replace(/\s+/g, ''));

  function inspect() {
    if (!atDestination()) return { state: 'changed' };
    const bodies = document.querySelectorAll('div.ProseMirror.note-common-styles__textnote-body[contenteditable="true"][role="textbox"]');
    const titles = document.querySelectorAll('textarea[placeholder="記事タイトル"]');
    const editor = bodies[0];
    if (bodies.length !== 1 || titles.length !== 1 || !editor.isContentEditable || !visible(editor) || !visible(titles[0])) {
      return { state: 'waiting' };
    }
    const headerReady = Array.from(document.querySelectorAll('button, [role="button"]')).some((button) =>
      (label(button.getAttribute('aria-label')) || label(button.textContent)) && visible(button));
    if (!headerReady) return { state: 'waiting' };
    if (titles[0].value || editor.textContent.trim() || editor.querySelector('img, video, audio, iframe, table, hr') ||
        editor.children.length > 1 || (editor.firstElementChild && editor.firstElementChild.tagName !== 'P')) return { state: 'occupied' };
    return { state: 'ready', editor };
  }

  const { state, editor } = inspect();
  if (state !== 'ready') return state;
  if (html === undefined) return 'ready';

  const comparable = (value) => value.replace(/[\s\u200B\uFEFF]/gu, '');
  const expected = new DOMParser().parseFromString(html, 'text/html').body;
  const expectedText = comparable(expected.textContent);
  const expectedRule = !!expected.querySelector('hr');
  const data = new DataTransfer();
  data.setData('text/html', html);
  data.setData('text/plain', plainText);
  editor.focus();
  const readyToPaste = inspect();
  if (readyToPaste.state !== 'ready') return readyToPaste.state;
  if (readyToPaste.editor !== editor || document.activeElement !== editor) return 'waiting';
  const pasteOptions = { bubbles: true, cancelable: true, composed: true };
  const paste = new ClipboardEvent('paste', directClipboardData ? pasteOptions : { ...pasteOptions, clipboardData: data });
  // Firefox can expose an empty store when DataTransfer is passed through the constructor.
  if (directClipboardData) Object.defineProperty(paste, 'clipboardData', { value: data });
  editor.dispatchEvent(paste);

  function result() {
    if (!atDestination() || !editor.isConnected) return 'partial';
    const actual = comparable(editor.textContent);
    if (actual && actual === expectedText) return 'completed';
    if (!actual && expectedRule && editor.querySelector('hr')) return 'completed';
    return null;
  }

  const immediately = result();
  if (immediately) return immediately;
  return new Promise((resolve) => {
    function finish(value) {
      observer.disconnect();
      clearTimeout(timer);
      resolve(value);
    }
    const observer = new MutationObserver(() => {
      const value = result();
      if (value) finish(value);
    });
    observer.observe(editor, { childList: true, characterData: true, subtree: true });
    const timer = setTimeout(() => {
      finish(result() ?? (editor.textContent || editor.querySelector('hr, pre, blockquote') ? 'partial' : 'rejected'));
    }, 1500);
  });
}
