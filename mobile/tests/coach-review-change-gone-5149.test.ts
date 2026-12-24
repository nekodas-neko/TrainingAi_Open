import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as outcome from '../src/features/coach/data/changeOutcome.ts';

// #5149: the "Review change" screen offers no Hold to apply once the preview refuses. Made-up values.
const measured = { drift: [] };
const gone = { drift: [], refusal: 'made-up reason' };

test('Hold to apply needs a measured preview that is in date and not refused', () => {
  assert.equal(outcome.canHoldApply(measured, null), true);
  assert.equal(outcome.canHoldApply(measured, 'unknown'), true);
  assert.equal(outcome.canHoldApply(gone, null), false);
  assert.equal(outcome.canHoldApply(gone, 'unknown'), false);
  assert.equal(outcome.canHoldApply({ drift: [{}] }, null), false);
  assert.equal(outcome.canHoldApply(measured, 'partial'), false);
  assert.equal(outcome.canHoldApply(measured, 'undetermined'), false);
  assert.equal(outcome.canHoldApply(null, null), false);
});

test('the screen swaps the whole footer for OK when the preview refuses', () => {
  const screen = readFileSync(new URL('../src/features/coach/screens/CoachScreen.tsx', import.meta.url), 'utf8');
  const footer = screen.slice(screen.indexOf('title="Review change"'), screen.indexOf('<ChangeRows patch={args.patch}'));
  const [refused, offered] = footer.split(') : (', 2);
  assert.match(refused, /offersNoApply\(preview\) \?[\s\S]*title="OK"/);
  assert.doesNotMatch(refused, /HoldButton|Undoable/);
  assert.match(offered, /HoldButton[\s\S]*Undoable until your next workout/);
  assert.match(screen, /!canHoldApply\(preview, outcome\)\) return;/);
});
