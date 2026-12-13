'use strict';

const chatProbe = document.getElementById('chat-probe');
const chatResult = document.getElementById('chat-result');

function observeChatCopy(expectedUrl, command) {
  if (window.top !== window || location.href !== expectedUrl || location.origin !== 'https://chatgpt.com') {
    throw new Error('観測を開始したChatGPTの会話を表示してください。');
  }
  const probeKey = Symbol.for('CopyPasteNote.verification.chatCopy');
  const previous = window[probeKey];
  if (command === 'read') return previous?.snapshot() ?? null;
  if (command === 'fail-next' || command === 'repeat-notification') {
    return previous?.command(command) ?? null;
  }
  previous?.stop();
  if (command === 'stop') return null;

  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const clipboard = navigator.clipboard;
  const restoreMethods = [];
  let click = null;
  let copyKey = null;
  let copy = null;
  let copyEvent = null;
  let execCopy = null;
  let execAttempt = null;
  let write = null;
  let copyCount = 0;
  let writeCount = 0;
  let nextActionId = 0;
  let failNext = false;
  let stale = 0;
  let duplicate = 0;
  const actions = [];
  const active = () => !controller.signal.aborted && location.href === expectedUrl;
  const stop = () => {
    controller.abort();
    for (const restore of restoreMethods) restore();
    if (window[probeKey]?.stop === stop) delete window[probeKey];
  };
  const hash = async (value) => {
    if (!value) return null;
    const bytes = new TextEncoder().encode(value.replace(/\r\n/g, '\n'));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest));
  };

  const currentClick = () => active() && click && click.event === window.event ? click : null;
  function acceptCandidate(action, candidate) {
    if (action.candidate) {
      duplicate++;
      return false;
    }
    if (!active() || action !== click || performance.now() - action.at >= 2000) {
      stale++;
      return false;
    }
    action.candidate = candidate;
    return true;
  }

  function recordCandidate(action, source, text) {
    if (!text?.trim()) return;
    const operation = { source, digest: null };
    if (acceptCandidate(action, operation)) {
      void hash(text).then((digest) => { operation.digest = digest; });
    }
  }

  // A replay exercises the same gate and never writes to the system clipboard.
  function snapshot() {
    return {
      click: click ? { shift: click.shift, detail: click.detail } : null,
      copyKey, copy, execCopy, write, copyCount, writeCount, stale, duplicate, failNext,
      actions: actions.map(({ id, failed, candidate, simulated }) => ({
        id, failed, simulated, source: candidate?.source, digest: candidate?.digest,
      })),
    };
  }

  window[probeKey] = {
    stop,
    snapshot,
    command(name) {
      if (name === 'fail-next') failNext = true;
      if (name === 'repeat-notification' && click?.candidate) acceptCandidate(click, click.candidate);
      return snapshot();
    },
  };
  const expiration = setTimeout(stop, 300_000);
  controller.signal.addEventListener('abort', () => clearTimeout(expiration), { once: true });
  window.addEventListener('pagehide', stop, options);
  window.addEventListener('keydown', (event) => {
    if (active() && event.isTrusted && event.ctrlKey &&
        (event.code === 'KeyC' || event.key.toLowerCase() === 'c')) {
      copyKey = { shift: event.shiftKey, at: performance.now() };
    }
  }, options);
  window.addEventListener('click', (event) => {
    if (!active() || !event.isTrusted) return;
    const button = event.target?.closest?.('button');
    if (!button?.closest('main, [role="main"]')) return;
    const label = button.getAttribute('aria-label') ?? '';
    const testId = button.getAttribute('data-testid') ?? '';
    if (/^コピーする$|^copy(?: response)?$/i.test(label) || testId === 'copy-turn-action-button') {
      click = { id: ++nextActionId, event, shift: event.shiftKey, detail: event.detail, at: performance.now(), simulated: failNext };
      actions.push(click);
      if (actions.length > 12) actions.shift();
      failNext = false;
    }
  }, options);
  window.addEventListener('copy', (event) => {
    if (!active() || !event.isTrusted) return;
    const selection = window.getSelection();
    const node = selection?.anchorNode;
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    const now = performance.now();
    const keyboard = now - (copyKey?.at ?? -Infinity) < 500 && (!click || copyKey.at > click.at);
    const answerAction = execAttempt?.action ?? null;
    if (!answerAction && !element?.closest('main, [role="main"]')) return;
    if (execAttempt) execAttempt.event = event;
    const operation = { shift: answerAction ? answerAction.shift : keyboard ? copyKey.shift : null };
    copy = operation;
    copyEvent = event;
    copyCount++;
    void hash(selection?.toString()).then((value) => { operation.selection = value; });
    void hash(event.clipboardData?.getData('text/plain')).then((value) => { operation.eventText = value; });
    setTimeout(() => {
      operation.cancelled = event.defaultPrevented;
      if (copyEvent === event) copyEvent = null;
    }, 0);
  }, options);
  window.addEventListener('copy', (event) => {
    if (!active() || event !== copyEvent) return;
    const operation = copy;
    void hash(event.clipboardData?.getData('text/plain')).then((value) => { operation.lateText = value; });
  }, { signal: controller.signal });

  function wrapMethod(target, name, makeWrapper) {
    const original = target?.[name];
    if (typeof original !== 'function') return;
    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    const wrapped = makeWrapper(original);
    Object.defineProperty(target, name, { configurable: true, writable: true, enumerable: descriptor?.enumerable ?? false, value: wrapped });
    restoreMethods.push(() => {
      if (target[name] !== wrapped) return;
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else delete target[name];
    });
  }

  wrapMethod(DataTransfer.prototype, 'setData', (original) => function (...args) {
    const result = Reflect.apply(original, this, args);
    if (active() && this === copyEvent?.clipboardData && typeof args[1] === 'string' &&
        typeof args[0] === 'string' && ['text/plain', 'text'].includes(args[0].toLowerCase())) {
      const operation = copy;
      void hash(args[1]).then((value) => { operation.setText = value; });
    }
    if (active() && execAttempt?.event?.clipboardData === this && typeof args[1] === 'string' &&
        typeof args[0] === 'string' && ['text/plain', 'text'].includes(args[0].toLowerCase())) {
      execAttempt.text = args[1];
    }
    return result;
  });

  wrapMethod(document, 'execCommand', (original) => function (...args) {
    const action = currentClick();
    if (!action || typeof args[0] !== 'string' || args[0].toLowerCase() !== 'copy') {
      return Reflect.apply(original, this, args);
    }
    const outerAttempt = execAttempt;
    const attempt = { action, event: null, text: '' };
    execAttempt = attempt;
    try {
      const result = action.simulated ? false : Reflect.apply(original, this, args);
      execCopy = { success: result };
      if (result) recordCandidate(action, 'execCommand', attempt.text);
      else action.failed = true;
      return result;
    } finally {
      execAttempt = outerAttempt;
    }
  });

  for (const method of ['writeText', 'write']) {
    wrapMethod(clipboard, method, (original) => function (...args) {
      const action = currentClick();
      const result = action?.simulated ? Promise.reject(new DOMException('試験用の書き込み失敗', 'NotAllowedError'))
        : Reflect.apply(original, this, args);
      if (action) {
        const operation = { method, shift: action.shift, detail: action.detail, success: null };
        write = operation;
        writeCount++;
        void result.then(async () => {
          if (!active()) return;
          operation.success = true;
          if (method === 'writeText' && typeof args[0] === 'string') {
            recordCandidate(action, method, args[0]);
            operation.text = await hash(args[0]);
          } else if (method === 'write' && Array.isArray(args[0])) {
            const item = args[0].find((entry) => entry.types.includes('text/plain'));
            if (item) {
              const text = await (await item.getType('text/plain')).text();
              recordCandidate(action, method, text);
              operation.text = await hash(text);
            }
          }
        }, () => { operation.success = false; action.failed = true; }).catch(() => {});
      }
      return result;
    });
  }
  return { armed: true };
}

async function useChatProbe(tab, inTab) {
  chatProbe.hidden = false;
  form.hidden = true;
  form.previousElementSibling.hidden = true;
  const openTab = document.getElementById('open-chat-probe-tab');
  if (inTab) {
    document.title = 'コピペnote コピー照合';
    openTab.parentElement.hidden = true;
  } else {
    openTab.addEventListener('click', () => {
      const url = new URL(extension.runtime.getURL('note-probe.html'));
      url.searchParams.set('verifyTab', tab.id);
      void extension.tabs.create({ url: url.href });
    });
  }
  async function run(command) {
    const [injection] = await extension.scripting.executeScript({
      target: { tabId: tab.id }, world: 'MAIN', func: observeChatCopy, args: [tab.url, command],
    });
    return injection?.result;
  }
  const shift = (value) => value === true ? 'あり' : value === false ? 'なし' : '不明';
  const describe = (result, digest) => {
    if (!result) {
      chatResult.textContent = '観測は停止中です。';
      return;
    }
    const compare = (expected) => !expected || !digest ? '未照合' :
      expected.join(',') === digest.join(',') ? '一致' : '不一致';
    const lines = [`copyイベント ${result.copyCount}回／Clipboard API ${result.writeCount}回`];
    if (result.copyKey) lines.push(`Ctrl+C のShift ${shift(result.copyKey.shift)}`);
    if (result.copy) {
      const show = (value) => value ? compare(value) : 'なし';
      lines.push(`copyのShift ${shift(result.copy.shift)}、選択本文 ${show(result.copy.selection)}、イベントの本文（先頭 ${show(result.copy.eventText)}／後段 ${show(result.copy.lateText)}／setData ${show(result.copy.setText)}）、キャンセル ${shift(result.copy.cancelled)}`);
    }
    if (result.click) lines.push(`回答ボタンのShift ${shift(result.click.shift)}、${result.click.detail ? 'ポインター' : 'キーボード等'}`);
    if (result.execCopy) lines.push(`execCommand(copy) ${result.execCopy.success ? '成功' : '失敗'}`);
    if (result.write) lines.push(`${result.write.method} ${result.write.success === true ? '成功' : result.write.success === false ? '失敗' : '処理中'}、実際のコピー内容と ${compare(result.write.text)}`);
    if (result.failNext) lines.push('次の回答コピーのみ失敗を注入します');
    for (const action of result.actions) {
      const status = action.source ? `候補1件、実クリップボードと ${compare(action.digest)}`
        : action.failed ? '書き込み失敗、候補0件' : '成功通知なし、候補0件';
      lines.push(`操作${action.id} ${status}${action.simulated ? '（試験用の失敗注入）' : ''}`);
    }
    lines.push(`重複破棄 ${result.duplicate}件、期限切れ・旧操作の破棄 ${result.stale}件`);
    chatResult.textContent = lines.join('。');
  };
  const reportError = () => { chatResult.textContent = '観測できません。指定した会話を開いて拡張を起動し直してください。'; };
  document.getElementById('start-chat-probe').addEventListener('click', () => {
    run('start').then(() => { chatResult.textContent = '観測中です。'; }).catch(reportError);
  });
  document.getElementById('stop-chat-probe').addEventListener('click', () => {
    run('stop').then(() => describe(null)).catch(reportError);
  });
  document.getElementById('fail-chat-copy').addEventListener('click', () => {
    run('fail-next').then(describe).catch(reportError);
  });
  document.getElementById('repeat-copy-notification').addEventListener('click', () => {
    run('repeat-notification').then(describe).catch(reportError);
  });
  document.getElementById('compare-paste').addEventListener('paste', (event) => {
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain').replace(/\r\n/g, '\n');
    const bytes = new TextEncoder().encode(text);
    Promise.all([run('read'), crypto.subtle.digest('SHA-256', bytes)])
      .then(([result, digest]) => describe(result, Array.from(new Uint8Array(digest))))
      .catch(reportError);
  });
  run('read').then(describe).catch(reportError);
}

async function initializeChatProbe() {
  const target = new URL(location.href).searchParams.get('verifyTab');
  const tab = target === null ? (await extension.tabs.query({ active: true, currentWindow: true }))[0]
    : await extension.tabs.get(Number(target));
  if (/^https:\/\/chatgpt\.com\/c\/[a-f0-9-]+(?:[?#].*)?$/.test(tab?.url ?? '')) await useChatProbe(tab, target !== null);
}

void initializeChatProbe();
