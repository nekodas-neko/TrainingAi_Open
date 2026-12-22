import assert from 'node:assert/strict';
import { test } from 'node:test';
import { userLabel } from '../src/features/coach/data/speaker.ts';
import { firstBlockLabel, parseMarkdown } from '../src/shared/ui/markdown-model.ts';
import { coachAnnouncement } from '../src/features/coach/data/announcements.ts';

// #4405 item 6, as reworked in review: each block stays its own element and only the first says who spoke.
const labels = (text: string) =>
  parseMarkdown(text).map((block, i) => (i === 0 ? firstBlockLabel('Coach', block) : null));

test('your message is labelled "You:"', () => {
  assert.equal(userLabel('How was my week?'), 'You: How was my week?');
});
test('only the first block of a reply says "Coach:", without markdown marks', () => {
  const found = labels('**Good** week.\n\n- add water\n- sleep\n\nSee you Friday.');
  assert.equal(found[0], 'Coach: Good week.');
  assert.ok(found.length > 1 && found.slice(1).every((label) => label === null));
});
test('a reply that starts with a list or a table is labelled on its first element', () => {
  assert.equal(labels('- add water\n- sleep')[0], 'Coach: add water');
  assert.equal(labels('| Day | Steps |\n| --- | --- |\n| Mon | 8000 |')[0], 'Coach: Day');
});
test('a reply with a link is labelled like any other, and its blocks are not merged', () => {
  const found = labels('See [the guide](https://example.com/a).\n\nThen rest.');
  assert.equal(found[0], 'Coach: See the guide.');
  assert.equal(found.length, 2);
});
test('a streamed reply is still announced once, not per update', () => {
  const thinking = { busy: true, error: null, reply: 'Part' };
  assert.equal(coachAnnouncement(thinking, { busy: true, error: null, reply: 'Part of it' }), null);
  const done = { busy: false, error: null, reply: 'Part of it, done.' };
  assert.equal(coachAnnouncement(thinking, done), 'Coach replied: Part of it, done.');
  assert.equal(coachAnnouncement(done, done), null);
});

// The real MarkdownText, drawn with stand-ins that print the props they receive.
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
const { drawn } = await import('./fixtures/props-stubs.ts');
const spoken = (text: string, speaker?: string) =>
  drawn(renderToStaticMarkup(React.createElement(MarkdownText, { speaker }, text)))
    .filter((e) => e.ui === 'AppText' && 'accessibilityLabel' in e.props)
    .map((e) => e.props.accessibilityLabel);

test('rendered: one label on the first block, none elsewhere, none without a speaker', () => {
  const text = 'First **bold** thought.\n\nSee [a link](https://example.com/a).\n\nLast one.';
  assert.deepEqual(spoken(text, 'Coach'), ['Coach: First bold thought.']);
  assert.deepEqual(spoken(text), []);
});
