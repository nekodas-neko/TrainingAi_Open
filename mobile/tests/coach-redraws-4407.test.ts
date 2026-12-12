import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UIMessage } from 'ai';
import {
  markdownParseCount,
  parseMarkdownCached,
} from '../src/shared/ui/markdown-model.ts';
import { bubbleHandlers } from '../src/features/coach/data/bubble-handlers.ts';
import { coachStore, id } from './fixtures/coach-store.ts';

// #4407 item 1: a bubble that did not change is not redrawn or re-parsed.
const React = await import('react');
(globalThis as { React?: unknown }).React = React;
const { registerHooks } = await import('node:module');
const markdownText = new URL('../src/shared/ui/MarkdownText.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL === markdownText &&
      ['react-native', './AppText', './Stack', '../theme/ThemeProvider'].includes(specifier)
    )
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
const { MarkdownText } = await import(markdownText);
const draw = (texts: string[]) =>
  texts.forEach((text) => renderToStaticMarkup(React.createElement(MarkdownText, null, text)));

const thread = Array.from({ length: 30 }, (_, n) => `Reply ${n}: **steady** week, see [notes](https://example.com/${n}).`);

test('with 30 replies drawn, five more draws parse nothing', () => {
  draw(thread);
  const before = markdownParseCount();
  for (let keystroke = 0; keystroke < 5; keystroke++) draw(thread);
  assert.equal(markdownParseCount(), before);
});
test('a streamed update parses only the reply that changed', () => {
  draw(thread);
  const before = markdownParseCount();
  const streaming = [...thread.slice(0, -1), `${thread.at(-1)} And one more line.`];
  draw(streaming);
  assert.equal(markdownParseCount() - before, 1);
});
test('the same text gives the same blocks, and a changed text gives its own', () => {
  assert.equal(parseMarkdownCached('One **bold** word.'), parseMarkdownCached('One **bold** word.'));
  assert.notEqual(parseMarkdownCached('One **bold** word.'), parseMarkdownCached('One *bold* word.'));
});
test('the cache stays small however much streams through it', () => {
  for (let n = 0; n < 500; n++) parseMarkdownCached(`partial reply ${n}`);
  const before = markdownParseCount();
  parseMarkdownCached('partial reply 0');
  assert.equal(markdownParseCount() - before, 1, 'the oldest entries were dropped');
  parseMarkdownCached('partial reply 499');
  assert.equal(markdownParseCount() - before, 1, 'the newest is still held');
});
test('MarkdownText is a memoised component, so an unchanged reply is not drawn again', () => {
  assert.equal((MarkdownText as { $$typeof: symbol }).$$typeof, Symbol.for('react.memo'));
});

test('the handlers a bubble gets are made once and reach the conversation and the latest navigate', () => {
  const calls: string[] = [];
  const conversation = {
    resolve: (i: string) => calls.push(`resolve ${i}`),
    noteOpen: (i: string) => calls.push(`open ${i}`),
    reopen: (i: string) => calls.push(`reopen ${i}`),
    undone: (i: string) => calls.push(`undone ${i}`),
    stop: () => calls.push('stop'),
  };
  let target = (d: unknown) => calls.push(`first ${JSON.stringify(d)}`);
  const handlers = bubbleHandlers(conversation, (i) => calls.push(`review ${i}`), () => target as never);
  handlers.onResult('a', { status: 'shown' } as never);
  handlers.onOpen('b', null);
  handlers.onReopen('c');
  handlers.onReview('d', {} as never);
  target = (d: unknown) => calls.push(`second ${JSON.stringify(d)}`);
  handlers.onNavigate({ kind: 'x' } as never);
  assert.deepEqual(calls, [
    'resolve a',
    'open b',
    'reopen c',
    'review d',
    'stop',
    'second {"kind":"x"}',
  ]);
});

test('a change to one message leaves every other message the very same object', async () => {
  const f = coachStore(),
    chat = f.open();
  await chat.initialize();
  const card = {
    id: id(300),
    role: 'assistant',
    parts: [
      {
        type: 'tool-renderChangePreview',
        toolCallId: 'card-1',
        state: 'input-available',
        input: {},
      },
    ],
  } as unknown as UIMessage;
  const text = (n: number, role: 'user' | 'assistant'): UIMessage => ({
    id: id(310 + n),
    role,
    parts: [{ type: 'text', text: `Line ${n}` }],
  });
  chat.chat.messages = [text(1, 'user'), text(2, 'assistant'), card, text(3, 'user')];
  const before = [...chat.chat.messages];
  chat.noteOpen('card-1', { status: 'stale', detail: 'Not applied.' } as never);
  await chat.send('Another question');
  const after = chat.chat.messages;
  assert.equal(after[0], before[0]);
  assert.equal(after[1], before[1]);
  assert.equal(after[3], before[3]);
  assert.notEqual(after[2], before[2], 'the card that changed is a new object');
  assert.equal((after[2].parts[0] as { state: string }).state, 'output-available');
  chat.dispose();
});
