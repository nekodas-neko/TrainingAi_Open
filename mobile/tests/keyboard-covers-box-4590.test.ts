import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyboardAvoidingBehavior, offsetToRevealBox } from '../src/shared/ui/keyboard-avoid';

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
