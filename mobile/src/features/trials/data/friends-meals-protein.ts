import { formatCount, formatFixed, formatKcal } from '@trainingai/shared/format/number';
import type { SharedMeal } from '@trainingai/shared/nutrition/label-payload';
import { sumMacroTotals } from '@trainingai/shared/nutrition/meal-macro-fit';
import { portionFigures, type FriendMeal } from '../../social/data/friend-meals';
import type { Friendship } from '../../social/data/models';

/**
 * Friends' meals by protein (#4852). The saved meals friends chose to share, in one list: grams of protein for each
 * 100 kcal, highest first, then by name. It only sorts: no advice, no target, nothing written or sent. A meal is
 * read from the friend's own library (`/api/friends/[id]/saved-meals`, opt-in on the friend's side), one friend at
 * a time, and held in memory only. The recipe's totals are the app's own `sumMacroTotals` over the shared meal and a
 * portion's figures its own `portionFigures`, so the list cannot disagree with the friend meal screen. No friend or
 * meal id is part of a row's text.
 */

/** A friend whose meals are read: the friendship's id is the route's, the user id opens the friend meal screen. */
export type MealFriend = { friendshipId: string; userId: string; name: string };

/** Accepted friends, A to Z by name, each once. */
export function mealFriends(rows: readonly Friendship[] | undefined): MealFriend[] {
  const seen = new Set<string>();
  return (rows ?? [])
    .filter((row) => row.status === 'accepted')
    .map((row) => ({ friendshipId: row.id, userId: row.otherUser.id, name: row.otherUser.displayName ?? row.otherUser.name ?? 'Friend' }))
    .filter((friend) => (seen.has(friend.userId) ? false : (seen.add(friend.userId), true)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Grams of protein for each 100 kcal of the whole recipe (the portion count cancels). Null for a meal with no
 * calories, which is left out rather than divided by zero.
 */
export function proteinPer100Kcal(meal: SharedMeal): number | null {
  const total = sumMacroTotals(meal.ingredients);
  if (!Number.isFinite(total.calories) || !Number.isFinite(total.proteinG) || total.calories <= 0) return null;
  return (total.proteinG * 100) / total.calories;
}

/** What one friend's read came to: their meals, or that nothing of theirs is shown, or that the read failed. */
export type FriendOutcome = { kind: 'meals'; meals: readonly FriendMeal[] } | { kind: 'off' } | { kind: 'failed' };

export type MealRow = {
  /** Position in the list; never an id. */
  key: string;
  /** The friend whose meal screen a tap opens. Used to navigate only, never shown. */
  userId: string;
  title: string;
  subtitle: string;
  /** What TalkBack reads: the whole row as one sentence. */
  spoken: string;
};

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The rows: each shared meal with calories, by protein for each 100 kcal (to one decimal, as shown, so two meals that
 * read the same are ordered by name), then meal name, then friend name. A friend whose read is not in `outcomes`, who
 * has sharing off or whose read failed adds nothing.
 */
export function mealRows(friends: readonly MealFriend[], outcomes: Readonly<Record<string, FriendOutcome | undefined>>): MealRow[] {
  const found: { friend: MealFriend; meal: SharedMeal; per100: number }[] = [];
  for (const friend of friends) {
    const outcome = outcomes[friend.userId];
    if (!outcome || outcome.kind !== 'meals') continue;
    for (const entry of outcome.meals) {
      const per100 = proteinPer100Kcal(entry.meal);
      if (per100 !== null) found.push({ friend, meal: entry.meal, per100: r1(per100) });
    }
  }
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
  found.sort((a, b) => b.per100 - a.per100 || byName(a.meal.name, b.meal.name) || byName(a.friend.name, b.friend.name));
  return found.map(({ friend, meal, per100 }, index) => {
    const portion = portionFigures(meal);
    const perPortion = meal.servings > 1 ? ' a portion' : '';
    const figures = `${formatCount(portion.proteinG)} g protein, ${formatKcal(portion.calories)}${perPortion}`;
    const density = `${formatFixed(per100, 1)} g protein per 100 kcal`;
    return {
      key: String(index),
      userId: friend.userId,
      title: `${friend.name}: ${meal.name}`,
      subtitle: `${figures} · ${density}`,
      spoken: `${friend.name}: ${meal.name}, ${figures}, ${density}.`,
    };
  });
}

export const NO_MEALS_TITLE = 'No shared meals yet';
export const NO_MEALS_LINE = 'When a friend chooses to share their saved meals, they are listed here by protein for each 100 kcal.';
export const MEALS_NOTE =
  'Only meals a friend chose to share are listed, and a meal with no calories is left out. Protein for each 100 kcal is the whole recipe’s protein over its calories; the grams and kcal shown are for one portion. It is a sort, not advice and not a target. Tap a meal to open that friend’s meals, where you can copy it. The list is held on this phone only while this screen is open.';
