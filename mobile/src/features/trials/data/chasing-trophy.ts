import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { achievementGroups } from '../../rewards/data/view';

/**
 * Chasing the same trophy, on a friend's profile: the achievements neither of you has unlocked yet, from the two lists
 * the app already holds (your own, and the friend's profile it already read). Only an achievement in both lists is
 * listed, so it is one both of you can see. The only figure shown is your own progress toward it, as the achievement's
 * own screen shows it; nothing of the friend's progress, level or dates is used, and the answer is judged only when
 * neither list was marked as judged without a read (#4553), since such a list can read a trophy as locked when it is not.
 */
type AchievementLike = { id: string; name: string; category: string; unlocked: boolean; current: number; goal: number };

export type ChasedItem = { id: string; name: string; progress: string | null };
export type ChasedGroup = { category: string; items: ChasedItem[]; text: string; spoken: string };

/** "12 / 30", as the achievement's own screen writes it; null for an achievement with no goal figure. */
export const progressText = (current: number, goal: number) =>
  Number.isFinite(current) && Number.isFinite(goal) && goal > 0 ? `${formatCount(Math.min(current, goal))} / ${formatCount(goal)}` : null;

const byName = (a: ChasedItem, b: ChasedItem) => a.name.localeCompare(b.name);

/** Per category, in the app's order, the achievements locked for both of you, A to Z. */
export function chasedTogether(mine: readonly AchievementLike[], theirs: readonly AchievementLike[]): ChasedGroup[] {
  const theirsById = new Map(theirs.map((row) => [row.id, row]));
  const shared = mine.filter((row) => {
    const other = theirsById.get(row.id);
    return !!other && !row.unlocked && !other.unlocked;
  });
  return achievementGroups(shared as unknown as Parameters<typeof achievementGroups>[0]).map((group) => {
    const items = (group.items as unknown as AchievementLike[])
      .map((row) => ({ id: row.id, name: row.name, progress: progressText(row.current, row.goal) }))
      .sort(byName);
    const text = items.map((item) => (item.progress ? `${item.name} (${item.progress})` : item.name)).join(', ');
    return { category: group.category, items, text, spoken: `${group.category}: ${text}.` };
  });
}

export const chasedCount = (groups: readonly ChasedGroup[]) => groups.reduce((n, g) => n + g.items.length, 0);

export const CHASED_NONE = 'There is no achievement you are both still working on.';
export const CHASED_NOTE =
  'These are the achievements neither of you has unlocked yet. The figure beside each is your own progress; nothing of your friend’s progress is shown. It is a list, not a race.';
export const CHASED_JUDGED_LINE = 'The achievements could not all be judged just now, so this is not shown.';
export const chasedLead = (n: number) => `${plural(n, 'achievement', 'achievements')} neither of you has unlocked yet.`;
export const chasedFriendNone = (name: string) => `${name} has no achievements showing yet, so there is nothing to compare.`;
