import { formatKcal } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import type { NutrientDaysAnswer, Slot } from './nutrient-days.ts';
import { mealRowText, reachedAmount, type MealSlot, type SlotRow as ProteinRow } from './protein-meals.ts';

/**
 * Calories by meal slot (#4913): for each of the person's own meal slots, the average calories on the days that slot
 * was logged, with how many days that is. A slot not logged on a day is not a 0 in the average. The server sends the
 * averages; this file only words them.
 */
export type SlotRow = { key: string; name: string; text: string; spoken: string };

/** One slot as it shows and as TalkBack reads it, in the person's own slot order. */
export function slotRows(slots: readonly Slot[]): SlotRow[] {
  return slots.map((slot, index) => {
    const days = plural(slot.days, 'day', 'days');
    return {
      key: `${index}:${slot.name}`,
      name: slot.name,
      text: `${formatKcal(slot.avgKcal)} · ${days}`,
      spoken: `${slot.name}: ${formatKcal(slot.avgKcal)} on average, over ${days} it was logged`,
    };
  });
}

export function hasSlots(answer: NutrientDaysAnswer): boolean {
  return answer.slots.length > 0;
}

export const MEAL_SLOTS_BASIS =
  'The last 30 days up to yesterday. Each slot is averaged only over the days you logged something in it, so a slot you skipped on a day does not count as zero. Slots follow your own meal slots, in your order. Nothing in the app reads it.';

export type MealRow = { key: string; name: string; kcal: string | null; lines: string[]; label: string };

/**
 * One list of the person's meals for the joined screen: their slots in their order, then any other the calories name.
 * A figure that is not there is left out of the row, never written as zero. A slot with neither is left out.
 */
export function mealList(slots: readonly MealSlot[], protein: readonly ProteinRow[], calories: readonly SlotRow[], threshold: number | null): MealRow[] {
  const ordered = [...slots].sort((a, b) => a.sortOrder - b.sortOrder).map((slot) => slot.name);
  const names = [...new Set([...ordered, ...calories.map((row) => row.name), ...protein.map((row) => row.name)])];
  return names.flatMap((name) => {
    const eaten = calories.find((row) => row.name === name);
    const week = protein.find((row) => row.name === name);
    if (!eaten && !week) return [];
    // `slotRows` words a slot as "kcal · days": the figure sits on the right and the days under the name.
    const [kcal, days] = eaten ? eaten.text.split(' · ') : [null, null];
    const lines = [...(week ? [`Protein ${mealRowText(week, threshold)}`] : []), ...(days ? [`Calories over ${days}`] : [])];
    const spoken = week
      ? `Protein ${week.grams} g over ${week.days} ${week.days === 1 ? 'day' : 'days'} this week${reachedAmount(week.grams, threshold) ? ', reached your amount' : ''}. `
      : '';
    return [{ key: name, name, kcal, lines, label: `${name}. ${spoken}${eaten ? eaten.spoken.slice(name.length + 2) : ''}`.trim() }];
  });
}
