// SPDX-License-Identifier: GPL-3.0-only
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const key = Symbol.for('CopyPasteNote.watcher');
  const startPath = location.origin + location.pathname;
  if (globalThis[key]?.path === startPath) return;
  globalThis[key]?.stop();
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const chat = location.origin === 'https://chatgpt.com';
  let copyKey;
  let contextAt = -Infinity;
  let answerClick = -Infinity;
  let armed = false;

  const reset = () => { copyKey = null; answerClick = -Infinity; contextAt = -Infinity; };
  function stop() {
    armed = false;
    reset();
    controller.abort();
    window.dispatchEvent(new Event('copypaste-note-stop'));
    if (globalThis[key]?.stop === stop) delete globalThis[key];
  }
  globalThis[key] = { stop, path: startPath };
  function onMessage(message) { if (message?.type === 'stop-watch') stop(); }
  api.runtime.onMessage.addListener(onMessage);
  controller.signal.addEventListener('abort', () => api.runtime.onMessage.removeListener(onMessage), { once: true });
  const active = () => armed && window.top === window && startPath === location.origin + location.pathname && document.visibilityState === 'visible';
  const request = (message) => api.runtime.sendMessage(message).catch(() => null);

  const sensitive = (element) => !!element?.closest?.('input[type="password"], [autocomplete~="current-password"], [autocomplete~="new-password"], [autocomplete~="one-time-code"], [autocomplete~="cc-number"], [autocomplete~="cc-csc"]');

  function selectedText() {
    const activeElement = document.activeElement;
    if (sensitive(activeElement)) return '';
    if (activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement) {
      return activeElement.selectionStart !== null ? activeElement.value.slice(activeElement.selectionStart, activeElement.selectionEnd) : '';
    }
    const selection = window.getSelection();
    const element = (node) => node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return sensitive(element(selection?.anchorNode)) || sensitive(element(selection?.focusNode)) ? '' : selection?.toString() ?? '';
  }

  window.addEventListener('blur', reset, options);
  document.addEventListener('visibilitychange', reset, options);
  window.addEventListener('pagehide', stop, options);
  window.addEventListener('keydown', (event) => {
    if (!active() || !event.isTrusted) return;
    contextAt = -Infinity;
    copyKey = (event.ctrlKey || event.metaKey) && (event.code === 'KeyC' || event.key.toLowerCase() === 'c') && !event.altKey
      ? { at: event.timeStamp, shift: event.shiftKey } : null;
  }, options);

  window.addEventListener('contextmenu', (event) => {
    if (active() && event.isTrusted && !sensitive(event.target)) contextAt = event.timeStamp;
  }, options);

  window.addEventListener('click', (event) => {
    if (event.isTrusted) contextAt = -Infinity;
    if (!chat || !active() || !event.isTrusted || sensitive(document.activeElement)) return;
    const button = event.target?.closest?.('button');
    if (!button?.closest('main, [role="main"]') ||
        (button.getAttribute('data-testid') !== 'copy-turn-action-button' && !/^コピーする$|^copy(?: response)?$/i.test(button.getAttribute('aria-label') ?? ''))) return;
    answerClick = event.timeStamp;
    void request({ type: 'copy-observed', kind: 'answer', timestamp: event.timeStamp, shift: event.shiftKey });
  }, options);

  const pending = new WeakMap();
  window.addEventListener('copy', (event) => {
    if (!active() || !event.isTrusted || sensitive(document.activeElement) || window.event?.type === 'click' ||
        (chat && event.timeStamp - answerClick < 80)) return;
    const key = copyKey && event.timeStamp - copyKey.at < 500 ? copyKey : null;
    copyKey = null;
    const contextCopy = event.timeStamp - contextAt < 15_000;
    contextAt = -Infinity;
    if (!key && !contextCopy) return;
    const operation = { type: 'copy-observed', kind: 'copy', timestamp: event.timeStamp,
      shift: key?.shift ?? null, original: selectedText() };
    pending.set(event, operation);
    setTimeout(() => {
      if (!active()) return;
      const captured = operation.explicit ?? '';
      const source = event.defaultPrevented ? captured : operation.original;
      if (typeof source === 'string' && source.length <= 250_000 && source.trim()) {
        void request({ ...operation, original: source, cancelled: event.defaultPrevented });
      } else if (chat && event.defaultPrevented && operation.original.trim()) {
        void request({ ...operation, original: undefined, cancelled: true });
      }
    }, 0);
  }, options);
  window.addEventListener('copy', (event) => {
    const operation = pending.get(event);
    if (operation) operation.explicit = event.clipboardData?.getData('text/plain');
  }, { signal: controller.signal });

  void request({ type: 'watch-ready' }).then((reply) => {
    if (controller.signal.aborted) return;
    if (reply?.ok === true) armed = true;
    else stop();
  });
})();
