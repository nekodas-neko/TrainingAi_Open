import assert from 'node:assert/strict';
import { test } from 'node:test';
import { button, group, leave, newPhone, press, showHub } from './fixtures/trials-hub-screen-4925.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4925: opening a card removes the row TalkBack was on, so focus moves to the card.
const stubs = await import('./fixtures/trials-hub-stubs-4925.ts');
const trial = trialById('race-times')!;

test('an opened card takes TalkBack focus once, and its Show less says it is expanded', async () => {
  await newPhone();
  await showHub();
  await press(group('Running and cardio'));
  await press(button(`${trial.name}. ${trial.sentence}`));
  assert.equal(stubs.focused.length, 1);
  assert.ok(stubs.focused[0]?.startsWith(`${trial.name}, off.`), String(stubs.focused[0]));
  assert.equal(button(`Show less of ${trial.name}`).getAttribute('aria-expanded'), 'true');
  await press(button(`Try ${trial.name}`));
  assert.equal(stubs.focused.length, 1, 'a later draw of the card leaves focus alone');
  await leave();
});
