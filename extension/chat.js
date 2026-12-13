// SPDX-License-Identifier: GPL-3.0-only
// Serialized into ChatGPT's main world. Only an isolated script can request a claim from the worker.
export function chatBridge(command, path, kind, timestamp) {
  const key = Symbol.for('CopyPasteNote.chat');
  const existing = window[key];
  if (command === 'stop') { existing?.stop(); return true; }
  if (location.origin !== 'https://chatgpt.com' || location.pathname !== path || window.top !== window) return null;
  if (command === 'claim') return existing?.claim(kind, timestamp) ?? null;
  if (existing?.path === path) return true;
  existing?.stop();

  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const restorers = [];
  const actions = new Map();
  let latestClick;
  let activeCopy;
  let execAttempt;
  const active = () => !controller.signal.aborted && location.pathname === path;
  const fresh = (operation) => active() && performance.now() - operation.timestamp < 2000;

  function stop() {
    controller.abort();
    for (const restore of restorers) restore();
    actions.clear();
    if (window[key]?.stop === stop) delete window[key];
  }

  function begin(type, event) {
    const operation = { timestamp: event.timeStamp, text: null, pending: 0 };
    const id = `${type}:${event.timeStamp}`;
    actions.set(id, operation);
    setTimeout(() => { if (actions.get(id) === operation) actions.delete(id); }, 2000);
    while (actions.size > 12) actions.delete(actions.keys().next().value);
    return operation;
  }

  function record(operation, text) {
    if (!fresh(operation) || typeof text !== 'string' || text.length > 250_000 || !text.trim()) return;
    if (operation.text !== null && operation.text !== text) operation.ambiguous = true;
    operation.text = text;
  }

  function wrap(target, name, factory) {
    const original = target?.[name];
    if (typeof original !== 'function') return;
    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    const replacement = factory(original);
    try {
      Object.defineProperty(target, name, { configurable: true, writable: true, enumerable: descriptor?.enumerable ?? false, value: replacement });
    } catch { return; }
    restorers.push(() => {
      if (target[name] !== replacement) return;
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else delete target[name];
    });
  }

  const isPlain = (format) => typeof format === 'string' && ['text', 'text/plain'].includes(format.toLowerCase());
  window.addEventListener('pagehide', stop, options);
  window.addEventListener('copypaste-note-stop', stop, options);
  window.addEventListener('blur', () => { latestClick = null; }, options);
  window.addEventListener('click', (event) => {
    if (!active() || !event.isTrusted) return;
    const button = event.target?.closest?.('button');
    if (!button?.closest('main, [role="main"]') ||
        (button.getAttribute('data-testid') !== 'copy-turn-action-button' && !/^コピーする$|^copy(?: response)?$/i.test(button.getAttribute('aria-label') ?? ''))) {
      latestClick = null;
      return;
    }
    latestClick = { event, operation: begin('answer', event) };
  }, options);

  window.addEventListener('copy', (event) => {
    if (!active() || !event.isTrusted) return;
    const context = { event, plain: undefined, attempt: execAttempt };
    activeCopy = context;
    if (execAttempt) execAttempt.copy = context;
    const operation = begin('copy', event);
    setTimeout(() => {
      if (activeCopy === context) activeCopy = null;
      if (!context.attempt && event.defaultPrevented) record(operation, context.plain);
    }, 0);
  }, options);

  wrap(DataTransfer.prototype, 'setData', (original) => function (...args) {
    const result = Reflect.apply(original, this, args);
    if (active() && this === activeCopy?.event.clipboardData && isPlain(args[0])) activeCopy.plain = args[1];
    return result;
  });
  wrap(DataTransfer.prototype, 'clearData', (original) => function (...args) {
    const result = Reflect.apply(original, this, args);
    if (this === activeCopy?.event.clipboardData && (!args.length || isPlain(args[0]))) activeCopy.plain = undefined;
    return result;
  });

  const clicked = () => active() && latestClick?.event === window.event ? latestClick.operation : null;
  wrap(document, 'execCommand', (original) => function (...args) {
    const operation = clicked();
    if (!operation || typeof args[0] !== 'string' || args[0].toLowerCase() !== 'copy') return Reflect.apply(original, this, args);
    const previous = execAttempt;
    const attempt = { copy: null };
    execAttempt = attempt;
    try {
      const result = Reflect.apply(original, this, args);
      if (result && attempt.copy?.event.defaultPrevented) record(operation, attempt.copy.plain);
      return result;
    } finally { execAttempt = previous; }
  });

  for (const method of ['writeText', 'write']) {
    wrap(navigator.clipboard, method, (original) => function (...args) {
      const operation = clicked();
      const result = Reflect.apply(original, this, args);
      if (operation) {
        operation.pending++;
        void Promise.resolve(result).then(async () => {
          if (method === 'writeText') record(operation, args[0]);
          else if (Array.isArray(args[0])) {
            const parts = args[0].filter((item) => item.types.includes('text/plain'));
            if (parts.length === 1) record(operation, await (await parts[0].getType('text/plain')).text());
          }
        }).catch(() => {}).finally(() => { operation.pending--; });
      }
      return result;
    });
  }

  window[key] = {
    path, stop,
    async claim(type, time) {
      const id = `${type}:${time}`;
      const operation = actions.get(id);
      if (!operation || operation.claiming) return null;
      operation.claiming = true;
      await new Promise((resolve) => setTimeout(resolve, 50));
      while (operation.pending && fresh(operation)) await new Promise((resolve) => setTimeout(resolve, 35));
      actions.delete(id);
      return fresh(operation) && !operation.ambiguous ? operation.text : null;
    },
  };
  return true;
}
