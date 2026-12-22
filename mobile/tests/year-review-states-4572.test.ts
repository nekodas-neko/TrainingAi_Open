import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { yearReviewView } from '../src/features/settings/data/year-review-state.ts';

// #4572 item 2. Your Year drew a grey block for ever when its first read failed or nobody was
// signed in, and had no pull to refresh.
const src = await readFile(new URL('../src/features/settings/screens/YearReviewScreen.tsx', import.meta.url), 'utf8');

test('nothing saved and the read failed: a failed state, not the skeleton', () => {
  assert.equal(yearReviewView({ hasData: false, connected: true, error: 'offline' }), 'failed');
});
test('signed out: the connect state, whether or not an error is set', () => {
  assert.equal(yearReviewView({ hasData: false, connected: false, error: null }), 'signed-out');
  assert.equal(yearReviewView({ hasData: false, connected: false, error: 'x' }), 'signed-out');
});
test('a first look still loading keeps the skeleton', () => {
  assert.equal(yearReviewView({ hasData: false, connected: true, error: null }), 'loading');
});
test('saved data always paints, even while refreshing or after a failed refresh', () => {
  assert.equal(yearReviewView({ hasData: true, connected: true, error: 'offline' }), 'ready');
  assert.equal(yearReviewView({ hasData: true, connected: true, error: null }), 'ready');
});
test('the screen draws the shared StateCard with Retry and Sign in, and pulls to refresh', () => {
  assert.match(src, /<StateCard[\s\S]*?action="Retry"/);
  assert.match(src, /<StateCard[\s\S]*?action="Sign in"[\s\S]*?onAction=\{openAccount\}/);
  assert.match(src, /<TabPanel refreshing=\{state\.refreshing\} onRefresh=\{state\.refresh\}>/);
});
