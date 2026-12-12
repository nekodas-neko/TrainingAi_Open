import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  keyboardAvoidingBehavior,
  keyboardOffsetFor,
  offsetToRevealBox,
  REVEAL_SETTLE_MS,
} from '../src/shared/ui/keyboard-avoid';

test('every container pads for the keyboard, Android included', () => {
  assert.equal(keyboardAvoidingBehavior(), 'padding');
});

test('a box under the keyboard scrolls up until it and its message clear it', () => {
  // 400 px of scroll view left above the keyboard; box at 380..428 in the content.
  const next = offsetToRevealBox({ contentY: 380, boxHeight: 48, offset: 0, visibleHeight: 400 });
  assert.equal(next, 380 + 48 + 64 - 400);
});

test('a box already clear of the keyboard does not move the page', () => {
  assert.equal(
    offsetToRevealBox({ contentY: 100, boxHeight: 48, offset: 0, visibleHeight: 400 }),
    null,
  );
});

test('never scrolls back up for a box that is visible', () => {
  assert.equal(
    offsetToRevealBox({ contentY: 500, boxHeight: 48, offset: 300, visibleHeight: 400 }),
    null,
  );
});

test('a box taller than the space left shows its top', () => {
  assert.equal(
    offsetToRevealBox({ contentY: 200, boxHeight: 600, offset: 0, visibleHeight: 300 }),
    200,
  );
});

test('unmeasured geometry changes nothing', () => {
  assert.equal(
    offsetToRevealBox({ contentY: NaN, boxHeight: 48, offset: 0, visibleHeight: 400 }),
    null,
  );
  assert.equal(
    offsetToRevealBox({ contentY: 380, boxHeight: 48, offset: 0, visibleHeight: 0 }),
    null,
  );
});

test('a tall box scrolled past its top is not dragged back up (the target > offset guard)', () => {
  // Its bottom is under the keyboard, but its top (100) is already above the offset (300).
  assert.equal(
    offsetToRevealBox({ contentY: 100, boxHeight: 600, offset: 300, visibleHeight: 300 }),
    null,
  );
  // Scrolled to just above its top, the same box does move to show its top.
  assert.equal(
    offsetToRevealBox({ contentY: 100, boxHeight: 600, offset: 50, visibleHeight: 300 }),
    100,
  );
});

test('the settle delay is named', () => {
  assert.equal(REVEAL_SETTLE_MS, 120);
});

test('the page offset is its window top minus the y its layout reports', () => {
  assert.equal(keyboardOffsetFor(48, 0), 48);
  assert.equal(keyboardOffsetFor(48, 48), 0);
  assert.equal(keyboardOffsetFor(NaN, 0), 0);
  assert.equal(keyboardOffsetFor(10, 40), 0);
});

// The wiring: reversing any of these leaves the pure helpers green, so read the sources.
const ui = (file: string) => readFileSync(new URL(`../src/shared/ui/${file}`, import.meta.url), 'utf8');

for (const file of ['PageLayout.tsx', 'Sheet.tsx', 'Screen.tsx']) {
  test(`${file} pads for the keyboard through keyboardAvoidingBehavior()`, () => {
    const text = ui(file);
    assert.match(text, /<KeyboardAvoidingView[^>]*behavior=\{keyboardAvoidingBehavior\(\)\}/s);
    assert.doesNotMatch(text, /behavior=\{Platform\.OS|behavior=\{undefined\}/);
  });
}

test('PageLayout and Screen give their KeyboardAvoidingView the measured window offset', () => {
  for (const file of ['PageLayout.tsx', 'Screen.tsx']) {
    const text = ui(file);
    assert.match(text, /keyboardVerticalOffset=\{avoid\.keyboardVerticalOffset\}/, file);
    assert.match(text, /onLayout=\{avoid\.onLayout\}/, file);
  }
});

test('every scroll view a page, sheet or start-up screen renders reveals the focused box', () => {
  assert.match(ui('RevealScrollView.tsx'), /useRevealFocusedBox\(view\)/);
  assert.match(ui('ReorderScrollView.tsx'), /useRevealFocusedBox\(view\)/);
  const page = ui('PageLayout.tsx');
  assert.match(page, /reorderable \? ReorderScrollView : RevealScrollView/);
  assert.doesNotMatch(page, /^\s*<ScrollView\b/m);
  assert.match(ui('Sheet.tsx'), /<ReorderScrollView/);
  assert.doesNotMatch(ui('Sheet.tsx'), /^\s*<ScrollView\b/m);
  assert.match(ui('Screen.tsx'), /<RevealScrollView/);
  assert.doesNotMatch(ui('Screen.tsx'), /^\s*<ScrollView\b/m);
});
