'use strict';

globalThis.recoveryProbe = Object.freeze({
  sourceKey: 'p08-transfer',
  articleUrl: 'https://note.com/notes/new',
  bodySelector: 'div.ProseMirror.note-common-styles__textnote-body[contenteditable="true"][role="textbox"]',

  isLoginRedirect(url) {
    const parsed = new URL(url);
    return parsed.origin === 'https://note.com' && parsed.pathname === '/login' &&
      parsed.searchParams.get('redirectPath') === '/notes/new';
  },

  isEditor(url) {
    const parsed = new URL(url);
    return parsed.origin === 'https://editor.note.com' && /^\/notes\/n[a-f0-9]+\/edit\/$/.test(parsed.pathname);
  },

  sample(mode) {
    const title = mode === 'login' ? 'P-08 未ログインからの復旧' :
      mode === 'missing' ? 'P-08 本文欄未検出からの復旧' : null;
    if (!title) throw new Error('試験の種類が不正です。');
    const emphasis = '原文を保持しました';
    const end = '手動貼り付けの試験文です。';
    return {
      original: `## ${title}\n\n**${emphasis}**\n\n${end}`,
      html: `<h2>${title}</h2><p><strong>${emphasis}</strong></p><p>${end}</p>`,
      plain: `${title}\n\n${emphasis}\n\n${end}`,
    };
  },
});
