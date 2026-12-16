import type { TrialId } from '../registry.ts';

/** The line under each Trial's switch: what turning it off does to what the Trial saved on this phone. */
export const SWITCH_OFF_NOTE = 'Turning this off clears what it saved on this phone.';

/**
 * Trials whose screens hold something the person typed. Switching one off forgets its saved views but keeps
 * what was typed (#4788): throwing away what someone wrote is data deletion, which is the owner's call.
 */
const KEEPS_WHAT_YOU_TYPED: Partial<Record<TrialId, string>> = {
  'lift-targets': 'Turning this off keeps the targets you set on this phone.',
  'weekly-targets': 'Turning this off keeps the targets you set on this phone and takes the reminder away.',
  'day-notes': 'Turning this off keeps your notes and tags on this phone. Only “Delete my notes” removes them.',
  checklist: 'Turning this off keeps your list and today’s ticks on this phone.',
  'pace-planner': 'Turning this off keeps your last distance on this phone.',
  'bedtime-plan': 'Turning this off keeps your wake time on this phone.',
  'warm-up-ladder': 'Turning this off keeps your warm-up ladder on this phone.',
  'friends-milestones': 'Turning this off keeps the totals it last saw on this phone.',
};

/** The line under a Trial's switch: the standard note, or the one that says typed values stay. */
export const switchOffNoteFor = (id: TrialId) => KEEPS_WHAT_YOU_TYPED[id] ?? SWITCH_OFF_NOTE;

/** Only the Trial that keeps something the person typed (the sleep target) asks before it is switched off. */
const ASKS_BEFORE_OFF: readonly TrialId[] = ['sleep-debt'];

export const switchOffNeedsConfirm = (id: TrialId) => ASKS_BEFORE_OFF.includes(id);

/** The words of the sheet in front of switching a Trial off. */
export function switchOffConfirm(name: string) {
  return {
    title: `Turn off ${name}?`,
    message: 'The sleep target you typed is deleted from this phone. Turning it on again starts without one.',
    confirm: 'Turn off and clear',
    cancel: 'Keep it on',
  };
}

/** What a tap on a switch does: change it now, or ask first when switching off would delete typed data. */
export function switchAction(id: TrialId, on: boolean): 'change' | 'confirm' {
  return !on && switchOffNeedsConfirm(id) ? 'confirm' : 'change';
}

/** The state of a Trial in words, so it never rests on the switch's colour alone. */
export const onOffText = (on: boolean) => (on ? 'On' : 'Off');

/** What TalkBack reads for a card's heading: the name, then whether it is on. */
export const trialHeadingLabel = (name: string, on: boolean) => `${name}, ${onOffText(on).toLowerCase()}`;

/** What TalkBack reads for a whole card's text in one stop: name and state, what it does, when it was opened. */
export const trialGroupLabel = (name: string, on: boolean, sentence: string, lastOpened: string) =>
  `${trialHeadingLabel(name, on)}. ${sentence} ${lastOpened}`;

/** Said when switching a Trial on makes its Open button appear, so it is not found by swiping past it. */
export const openAppearsAnnouncement = (name: string) => `Open ${name} is now available`;
