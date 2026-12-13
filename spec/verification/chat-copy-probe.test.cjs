'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

function fixture() {
  const url = 'https://chatgpt.com/c/00000000-0000-0000-0000-000000000000';
  const listeners = new Map();
  let time = 0;
  let textToCopy = '';
  let clipboardText = '以前の本文';
  const main = { closest: () => main };
  const window = {
    event: undefined,
    addEventListener(type, listener) {
      const entries = listeners.get(type) ?? [];
      entries.push(listener);
      listeners.set(type, entries);
    },
    getSelection: () => ({ anchorNode: { parentElement: main }, toString: () => '無関係な選択範囲' }),
  };
  window.top = window;
  class DataTransfer extends Map {
    setData(type, value) { this.set(type, value); }
    getData(type) { return this.get(type) ?? ''; }
  }
  function dispatch(type, event, handler = () => {}) {
    const previous = window.event;
    window.event = event;
    try {
      const [capture, bubble] = listeners.get(type) ?? [];
      capture?.(event);
      const result = handler();
      bubble?.(event);
      return result;
    } finally {
      window.event = previous;
    }
  }

  const document = {
    getElementById: () => ({}),
    execCommand() {
      const data = new DataTransfer();
      dispatch('copy', { isTrusted: true, clipboardData: data, defaultPrevented: true }, () => {
        data.setData('text/plain', textToCopy);
      });
      clipboardText = data.getData('text/plain');
      return true;
    },
  };
  const clipboard = {
    writeText(text) {
      return new Promise((resolve) => pending.push(() => { clipboardText = text; resolve(); }));
    },
  };
  const pending = [];
  const context = createContext({
    AbortController, DOMException, DataTransfer, TextEncoder, URL, document, window,
    Node: { ELEMENT_NODE: 1 }, location: new URL(url), navigator: { clipboard },
    performance: { now: () => time }, extension: { tabs: { query: async () => [] } },
    setTimeout: () => 0, clearTimeout: () => {},
    crypto: { subtle: { digest: async (_, bytes) => createHash('sha256').update(bytes).digest() } },
  });
  const source = readFileSync(join(__dirname, 'chat-copy-probe.js'), 'utf8');
  runInContext(source, context);
  const command = (name) => context.observeChatCopy(url, name);
  command('start');
  const answer = { closest: () => answer, getAttribute: (name) => name === 'aria-label' ? 'コピーする' : '' };
  const answerClick = (handler) => dispatch('click', { target: answer, isTrusted: true, shiftKey: true, detail: 1 }, handler);
  return {
    answerClick, clipboard, command, pending,
    clipboardText: () => clipboardText,
    advance: (ms) => { time += ms; },
    copy(text) { textToCopy = text; return document.execCommand('copy'); },
  };
}

test('a failed answer copy and an unrelated copy do not reuse or produce a candidate', () => {
  const f = fixture();
  f.answerClick(() => f.copy('回答A'));
  f.command('fail-next');
  assert.equal(f.answerClick(() => f.copy('回答B')), false);
  assert.equal(f.clipboardText(), '回答A');
  f.copy('別操作の本文');
  const result = f.command('read');
  assert.equal(result.actions[0].source, 'execCommand');
  assert.equal(result.actions[1].failed, true);
  assert.equal(result.actions[1].source, undefined);
});

test('two writes on one click emit one candidate and a new click can copy the same text', () => {
  const f = fixture();
  f.answerClick(() => { f.copy('回答A'); f.copy('回答A'); });
  f.command('repeat-notification');
  assert.equal(f.command('read').duplicate, 2);
  f.answerClick(() => f.copy('回答A'));
  const { actions, duplicate } = f.command('read');
  assert.equal(actions.length, 2);
  assert.equal(actions[0].source, 'execCommand');
  assert.equal(actions[1].source, 'execCommand');
  assert.equal(duplicate, 2);
});

test('success reported by the copy event path and Clipboard API on one click yields one candidate', async () => {
  const f = fixture();
  const secondSignal = f.answerClick(() => {
    f.copy('回答A');
    return f.clipboard.writeText('回答A');
  });
  f.pending.shift()();
  await secondSignal;
  const { actions, duplicate } = f.command('read');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].source, 'execCommand');
  assert.equal(duplicate, 1);
});

test('a late write from an earlier action or an expired action is discarded', async () => {
  const f = fixture();
  const earlier = f.answerClick(() => f.clipboard.writeText('回答A'));
  f.answerClick(() => f.copy('回答B'));
  f.pending.shift()();
  await earlier;
  assert.equal(f.command('read').actions[0].source, undefined);
  assert.equal(f.command('read').actions[1].source, 'execCommand');
  const expired = f.answerClick(() => f.clipboard.writeText('回答C'));
  f.advance(2000);
  f.pending.shift()();
  await expired;
  const result = f.command('read');
  assert.equal(result.actions[2].source, undefined);
  assert.equal(result.stale, 2);
});
