import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CONFIRMATION_COPY } from '../src/features/workouts/logging/confirmation-copy.ts';

const screen = readFileSync(new URL('../src/features/workouts/screens/GuidedWorkoutScreen.tsx', import.meta.url), 'utf8');

test('each confirm has one title, and leaving says where it goes', () => {
  assert.equal(CONFIRMATION_COPY.leave.confirmLabel, 'Back to session');
  assert.equal(CONFIRMATION_COPY.finish.title, 'Finish workout?');
  assert.equal(CONFIRMATION_COPY.discard.title, 'Discard workout?');
});

test('the sheet does not ask the question a second time inside its card', () => {
  const card = screen.slice(screen.indexOf('<ConfirmationCard'), screen.indexOf('</>', screen.indexOf('<ConfirmationCard')));
  assert.doesNotMatch(card, /\btitle=/);
  for (const reworded of ['Return to session?', 'Finish this workout?', 'Discard this workout?']) {
    assert.ok(!screen.includes(reworded), reworded);
  }
});

test('minimize has one spelling', () => {
  assert.doesNotMatch(screen, /Minimis/);
});

test('no message under a question title is itself a question', () => {
  const card = screen.slice(screen.indexOf('<ConfirmationCard'), screen.indexOf('</>', screen.indexOf('<ConfirmationCard')));
  const messages = [...card.matchAll(/(['`])((?:(?!\1).)*)\1/g)].map((m) => m[2]).filter((t) => /\s/.test(t));
  assert.ok(messages.length >= 2);
  for (const message of messages) assert.doesNotMatch(message, /\?\s*$|\?\s/, message);
});
