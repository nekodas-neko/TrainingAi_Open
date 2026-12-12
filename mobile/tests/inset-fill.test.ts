import assert from 'node:assert/strict';
import { test } from 'node:test';
import { insetFill } from '../src/shared/theme/inset-fill.ts';

const colors = { background: '#ffffff', raised: '#f5f5f5' };

test('in light a set-in row takes the raised grey, not white on the white card (#4393)', () => {
  const fill = insetFill({ mode: 'light', colors }, '99');
  assert.equal(fill, '#f5f5f5');
  assert.notEqual(fill.toLowerCase(), colors.background);
});

test('in dark the fill stays the page colour at its alpha (#4393)', () => {
  const dark = { background: '#050c06', raised: '#102013' };
  assert.equal(insetFill({ mode: 'dark', colors: dark }, '99'), '#050c0699');
  assert.equal(insetFill({ mode: 'dark', colors: dark }, '66'), '#050c0666');
});
