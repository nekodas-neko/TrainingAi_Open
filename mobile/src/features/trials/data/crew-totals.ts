import { isEstimatedOneRm } from '@trainingai/shared/1rm';
import { plural } from '@trainingai/shared/format/plural';
import { bestForId, type FriendFigures } from './tonight-lifts';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { E1RM_GLOSS } from './terms.ts';

/**
 * Crew totals: for each weighted lift, the sum of every person's best estimated one-rep max, over you and the
 * accepted friends whose lifts the app already lets you read (`GET /api/friends/[id]/lifts`, one friend at a time,
 * held in memory only and dropped on leaving). It matches on the exercise library id and nothing else, as Friends'
 * numbers for tonight's lifts does, and `bestForId` is that Trial's own best-usable-estimate rule. A bodyweight lift
 * is a rep max, which does not add up, so it is left out; a lift only one person has is not a crew. Each figure is
 * beside your own, with how many people it is the sum of. It lists nobody's figure, ranks nobody and gives no verdict.
 */
type Library = readonly { id: string; name: string; mergedInto?: string | null; exerciseType?: string | null }[];
type OwnRecord = { exerciseId?: string | null; estimated1rm: number };

export type CrewRow = { id: string; exercise: string; totalKg: number; people: number; mineKg: number | null };

/** The weighted lifts at least two of you have an estimate for, A to Z by name. */
export function crewRows(library: Library, mine: readonly OwnRecord[], friends: readonly Pick<FriendFigures, 'lifts'>[]): CrewRow[] {
  const rows: CrewRow[] = [];
  for (const entry of library) {
    if (entry.mergedInto || entry.exerciseType !== 'weighted') continue;
    const mineKg = bestForId(mine, entry.id);
    const theirs = friends.map((friend) => bestForId(friend.lifts, entry.id)).filter((kg): kg is number => kg !== null);
    const people = theirs.length + (mineKg === null ? 0 : 1);
    if (people < 2) continue;
    rows.push({ id: entry.id, exercise: entry.name.trim().replace(/\s+/g, ' '), totalKg: theirs.reduce((sum, kg) => sum + kg, 0) + (mineKg ?? 0), people, mineKg });
  }
  return rows.sort((a, b) => a.exercise.localeCompare(b.exercise));
}

/** "Squat: crew total 410 kg from 3 people. You 142 kg." The same text is what TalkBack reads. */
export function crewLine(row: CrewRow, unit: 'kg' | 'lb'): string {
  const figure = (kg: number) => oneRmTextIn(kg, 'weighted', unit) ?? '';
  return `${row.exercise}: crew total ${figure(row.totalKg)} from ${plural(row.people, 'person', 'people')}. ${row.mineKg === null ? 'You have no record.' : `You ${figure(row.mineKg)}.`}`;
}

/** How the accepted friends answered: how many share a usable figure, how many have none to show, how many could not be read. */
export function crewCounts(outcomes: readonly ('failed' | { lifts: readonly OwnRecord[] } | null)[]) {
  let sharing = 0;
  let none = 0;
  let failed = 0;
  for (const outcome of outcomes) {
    if (outcome === 'failed') failed += 1;
    else if (outcome && outcome.lifts.some((lift) => !!lift.exerciseId && isEstimatedOneRm(lift.estimated1rm))) sharing += 1;
    else if (outcome) none += 1;
  }
  return { sharing, none, failed };
}

export const crewIntro = (sharing: number, none: number) =>
  `You and ${plural(sharing, 'friend', 'friends')} who share lifts.${none > 0 ? ` ${plural(none, 'friend', 'friends')} left out: no lifts to show yet.` : ''}`;
export const NO_CREW_LINE = 'You have no accepted friends yet, so there is no crew to add up.';
export const NO_SHARED_LIFT_LINE = 'No lift has an estimate from at least two of you yet.';
export const CREW_NOTE =
  `Each total adds the best estimated one-rep max of everyone who has one for that lift, matched on the exercise itself. A lift only one of you has is not shown, and neither are bodyweight lifts, whose figure is a rep max and does not add up. It is a sum, not a ranking, and nothing in your plan or scores changes. Your friends’ figures are not kept on this phone. ${E1RM_GLOSS}`;
