import type { TrialId } from '../registry.ts';
import { TRIAL_VIEWS } from './trial-resources.ts';

/** The line under each Trial's switch: what turning it off does to what the Trial saved on this phone. */
export const SWITCH_OFF_NOTE = 'Turning this off clears what it saved on this phone.';

/**
 * Trials whose screens hold something the person typed. Switching one off forgets its saved views but keeps
 * what was typed (#4788): throwing away what someone wrote is data deletion, which is the owner's call.
 */
const KEEPS_WHAT_YOU_TYPED: Partial<Record<TrialId, string>> = {
  'rep-check': 'Turning this off keeps the numbers you kept until their 14 days are up.',
  'lift-targets': 'Turning this off keeps the targets you set on this phone.',
  'weekly-targets': 'Turning this off keeps the targets you set on this phone and takes the reminder away.',
  'day-notes': 'Turning this off keeps your notes and tags on this phone. Only “Delete my notes” removes them.',
  checklist: 'Turning this off keeps your list and today’s ticks on this phone.',
  'pace-planner': 'Turning this off keeps your last distance on this phone.',
  'bedtime-plan': 'Turning this off keeps your wake time on this phone.',
  'warm-up-ladder': 'Turning this off keeps your warm-up ladder on this phone.',
  'friends-reactions': 'Turning this off clears the cheers it saved on this phone and keeps the time you last looked.',
  'friends-milestones': 'Turning this off keeps the totals it last saw on this phone.',
  'self-experiments': 'Turning this off keeps your running experiment on this phone.',
  'protein-by-meal': 'Turning this off keeps your protein amount on this phone.',
  'strength-levels': 'Turning this off keeps your answer about which table to use on this phone.',
  'big-three-dots': 'Turning this off keeps your answer about which constants to use on this phone.',
  'since-you-looked': 'Turning this off keeps the server’s time you last looked on this phone and forgets which friends’ events you saw.',
  'body-chapters': 'Turning this off keeps your chapter names and dates on this phone.',
  'shoe-mileage': 'Turning this off keeps your shoe names and start dates on this phone.',
  'trainee-notes': 'Turning this off keeps your notes on this phone. Only “Delete my notes” removes them.',
  'what-i-sent': 'Turning this off keeps the programs it kept on this phone. Only “Delete what I kept” removes them.',
  'sleep-debt': 'Turning this off keeps your sleep need and pauses on this phone. Only “Delete my sleep need” removes them.',
};

/** For a Trial that saves nothing of its own: there is nothing to clear, so the note does not say it clears. */
export const SAVES_NOTHING_NOTE = 'This Trial saves nothing on this phone beyond its switch and note.';

/**
 * The line under a Trial's switch: the one that says typed values stay, or "saves nothing" for a Trial with no
 * saved view and nothing typed, or the standard note for one that does have views to clear (#4824).
 */
export const switchOffNoteFor = (id: TrialId) =>
  KEEPS_WHAT_YOU_TYPED[id] ?? (TRIAL_VIEWS[id]?.().length === 0 ? SAVES_NOTHING_NOTE : SWITCH_OFF_NOTE);

/** The state of a Trial in words, so it never rests on the switch's colour alone. */
export const onOffText = (on: boolean) => (on ? 'On' : 'Off');

/** What TalkBack reads for a card's heading: the name, then whether it is on. */
export const trialHeadingLabel = (name: string, on: boolean) => `${name}, ${onOffText(on).toLowerCase()}`;

/** What TalkBack reads for a whole card's text in one stop: name and state, what it does, when it was opened. */
export const trialGroupLabel = (name: string, on: boolean, sentence: string, lastOpened: string) =>
  `${trialHeadingLabel(name, on)}. ${sentence} ${lastOpened}`;

/** Said when switching a Trial on makes its Open button appear, so it is not found by swiping past it. */
export const openAppearsAnnouncement = (name: string) => `Open ${name} is now available`;
