import assert from 'node:assert/strict';
import { test } from 'node:test';
import { group, leave, newPhone, press, showHub, text } from './fixtures/trials-hub-screen-4925.ts';
import { updateTrial } from '../src/features/trials/data/trial-state.ts';

// #4925: the approved mockups' pill, tint and one-line footer.
const tint = (name: string) => group(name).parentElement.getAttribute('data-fill');
/** The fill behind a row's "x on". */
const pill = (name: string) => [...group(name).querySelectorAll('[data-fill]')].at(-1)?.getAttribute('data-fill');

test('each group row has its on count in a pill, filled once any is on', async () => {
  const storage = await newPhone();
  await updateTrial(storage, 'food-gap', { on: true });
  await showHub();
  assert.equal(pill('Food'), '#030');
  assert.equal(pill('Friends'), 'transparent');
  await leave();
});

test('only an open group’s row is tinted', async () => {
  await newPhone();
  await showHub();
  assert.equal(tint('Food'), '#111');
  await press(group('Food'));
  assert.equal(tint('Food'), '#030');
  assert.equal(tint('Friends'), '#111');
  await leave();
});

test('the footer is one line', async () => {
  await newPhone();
  await showHub();
  assert.ok(text().endsWith('Every Trial is off until you switch it on. Trials never change your scores or anything you’ve logged; a program a trainer sends changes your plan only if you switch it on. Your choices and notes stay on this phone.'));
  assert.doesNotMatch(text(), /Median:|features to try/);
  await leave();
});
