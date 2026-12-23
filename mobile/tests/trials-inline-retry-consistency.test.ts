import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// A failed read inside a screen that still works uses the shared InlineRetry (#4824), never a Retry button of its own.
const screen = (name: string) =>
  readFileSync(join(import.meta.dirname, `../src/features/trials/${name === 'MealSlotsTab' ? `components/${name}` : `screens/${name}TrialScreen`}.tsx`), 'utf8');

for (const name of ['ProgramsSent', 'FriendsTonightLifts', 'PacePlanner', 'MealSlotsTab']) {
  test(`${name} retries a failed read through InlineRetry, with no Retry button of its own`, () => {
    const source = screen(name);
    assert.match(source, /<InlineRetry\b/);
    assert.doesNotMatch(source, /<AppButton[^>]*title=\{?[`"']?(?:Retry|PROTEIN_RETRY)/, 'no hand-rolled Retry button');
  });
}

test('Run pace planner offers Retry when the runs could not be read', () => {
  assert.match(screen('PacePlanner'), /could not be read, so there is no reference beside the plan\.[^]*?onRetry=\{runs\.refresh\}/);
});
