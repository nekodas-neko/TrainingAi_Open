import { formatCount, formatVolumeKg } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import type { ChallengeMetric } from '@trainingai/shared/validation/friend-challenges';
import type { ChallengeSummary, TeamWeek } from './friend-challenges.ts';

/**
 * The team week lines (#4845): arithmetic on the group total the scoreboard already returns, and a result
 * text for a week that has ended. Only `total`, `target`, `daysLeft`, `reached` and `memberCount` are used:
 * a team week has no row for any one person, so nothing here names or ranks anyone.
 */
type Group = Pick<TeamWeek, 'total' | 'target' | 'daysLeft' | 'reached' | 'memberCount'>;

/** A figure with its unit: `7 sessions`, `9,400 kg`. */
const amount = (metric: ChallengeMetric, n: number) => (metric === 'sessions' ? plural(Math.round(n), 'session', 'sessions') : formatVolumeKg(Math.round(n)));
/** `7 of 10 sessions`, `9,400 of 12,000 kg`: the unit once, at the end. */
export function ofText(metric: ChallengeMetric, total: number, target: number): string {
  return metric === 'sessions'
    ? `${formatCount(Math.round(total))} of ${plural(target, 'session', 'sessions')}`
    : `${formatCount(Math.round(total))} of ${formatVolumeKg(target)}`;
}

/** What is left a day: a whole number when it divides evenly, otherwise "under" the next whole one. */
function perDay(metric: ChallengeMetric, left: number, days: number): string {
  const each = left / days;
  if (metric === 'sessions') {
    return Number.isInteger(each) ? `${each} a day` : `under ${Math.ceil(each)} a day`;
  }
  return `about ${formatVolumeKg(Math.round(each))} a day`;
}

/**
 * "7 of 10 sessions with 4 days left: 3 to go, under 1 a day." A target already met says so and how far over;
 * the last day has no "a day".
 */
export function catchUpLine(metric: ChallengeMetric, week: Group): string {
  const progress = ofText(metric, week.total, week.target);
  if (week.reached || week.total >= week.target) {
    const over = Math.round(week.total) - week.target;
    return over > 0 ? `${progress}: target reached, ${amount(metric, over)} over.` : `${progress}: target reached.`;
  }
  const left = Math.max(0, Math.ceil(week.target - week.total));
  if (week.daysLeft <= 1) return `${progress} on the last day: ${amount(metric, left)} to go today.`;
  // The unit is already in the first figure; the count to go repeats only the number for sessions and the kilograms for volume.
  const togo = metric === 'sessions' ? `${left} to go` : `${formatVolumeKg(left)} to go`;
  return `${progress} with ${plural(week.daysLeft, 'day', 'days')} left: ${togo}, ${perDay(metric, left, week.daysLeft)}.`;
}

/** What a screen reader says for the card: the group, never a person. */
export const catchUpSpoken = (metric: ChallengeMetric, week: Group) => `Team week, ${plural(week.memberCount, 'person', 'people')}. ${catchUpLine(metric, week)}`;

/** `7 to 14 Dec` from the week's two local dates; across a month it names both, `28 Nov to 5 Dec`. */
export function weekDates(startsOn: string, endsOn: string): string {
  const start = formatDateDisplay(startsOn, 'short');
  const end = formatDateDisplay(endsOn, 'short');
  const [startDay, startMonth] = start.split(' ');
  const [, endMonth] = end.split(' ');
  return startMonth === endMonth ? `${startDay} to ${end}` : `${start} to ${end}`;
}

/** "Team week, 7 to 14 Dec: 11 of 10 sessions, 4 people. Reached." / "9,400 of 12,000 kg ... Not reached." */
export function resultText(challenge: Pick<ChallengeSummary, 'metric' | 'startsOn' | 'endsOn'>, week: Group): string {
  const reached = week.reached || week.total >= week.target;
  return `Team week, ${weekDates(challenge.startsOn, challenge.endsOn)}: ${ofText(challenge.metric, week.total, week.target)}, ${plural(week.memberCount, 'person', 'people')}. ${reached ? 'Reached.' : 'Not reached.'}`;
}

/** A finished week the person is in that was a team week, newest first. */
export const finishedTeamWeeks = <T extends Pick<ChallengeSummary, 'mode' | 'finished' | 'myState' | 'endsOn'>>(challenges: readonly T[]): T[] =>
  challenges.filter((c) => c.mode === 'team' && c.finished && c.myState === 'accepted').sort((a, b) => b.endsOn.localeCompare(a.endsOn));

/** A team week the person is in that has not ended. */
export const runningTeamWeeks = <T extends Pick<ChallengeSummary, 'mode' | 'finished' | 'myState'>>(challenges: readonly T[]): T[] =>
  challenges.filter((c) => c.mode === 'team' && !c.finished && c.myState === 'accepted');

export const RESULT_NOTE =
  'The group figure only: no one is named or ranked. You share it yourself from your phone’s share sheet; nothing is sent from here.';
export const CATCH_UP_NOTE = 'Simple arithmetic on the group total. It names no one and compares no one.';
