import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SWITCH_OFF_NOTE } from '../src/features/trials/data/trial-switch.ts';

// #4768 item 1: each card says what switching off clears. Since #4824 no Trial asks before switching off.
test('the note under the switch says what turning off clears', () => {
  assert.equal(SWITCH_OFF_NOTE, 'Turning this off clears what it saved on this phone.');
});

// #4768 item 2: On or Off in words, in the heading's label too.
import { onOffText, trialHeadingLabel } from '../src/features/trials/data/trial-switch.ts';
import { readFileSync } from 'node:fs';

test('a card says On or Off in words, and TalkBack hears it with the name', () => {
  assert.equal(onOffText(true), 'On');
  assert.equal(onOffText(false), 'Off');
  assert.equal(trialHeadingLabel('Sleep debt', true), 'Sleep debt, on');
  assert.equal(trialHeadingLabel('Sleep debt', false), 'Sleep debt, off');
});

test('the Open button sits in a row that is there while off, so switching on moves nothing', () => {
  const screen = readFileSync(new URL('../src/features/trials/components/TrialCard.tsx', import.meta.url), 'utf8');
  assert.match(screen, /<View style=\{\{ minHeight: theme\.sizes\.button \}\}>\s*\{on &&/);
});

// #4768 item 4: TalkBack. One stop for the card's words, the switch speaks for itself, Open is announced.
import { openAppearsAnnouncement, trialGroupLabel } from '../src/features/trials/data/trial-switch.ts';

test('the card’s words are one TalkBack stop: name, state, sentence, last opened', () => {
  assert.equal(
    trialGroupLabel('Sleep debt', true, 'A made-up sentence.', 'Not opened yet'),
    'Sleep debt, on. A made-up sentence. Not opened yet',
  );
  assert.equal(openAppearsAnnouncement('Sleep debt'), 'Open Sleep debt is now available');
});
