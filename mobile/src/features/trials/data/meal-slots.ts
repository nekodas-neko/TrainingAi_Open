import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import type { NutrientDaysAnswer, Slot } from './nutrient-days.ts';

/**
 * Calories by meal slot (#4913): for each of the person's own meal slots, the average calories on the days that slot
 * was logged, with how many days that is. A slot not logged on a day is not a 0 in the average. The server sends the
 * averages; this file only words them.
 */
export type SlotRow = { key: string; name: string; text: string; spoken: string };

const kcal = (n: number) => `${formatCount(n)} kcal`;

/** One slot as it shows and as TalkBack reads it, in the person's own slot order. */
export function slotRows(slots: readonly Slot[]): SlotRow[] {
  return slots.map((slot, index) => {
    const days = plural(slot.days, 'day', 'days');
    return {
      key: `${index}:${slot.name}`,
      name: slot.name,
      text: `${kcal(slot.avgKcal)} · ${days}`,
      spoken: `${slot.name}: ${kcal(slot.avgKcal)} on average, over ${days} it was logged`,
    };
  });
}

export function hasSlots(answer: NutrientDaysAnswer): boolean {
  return answer.slots.length > 0;
}

export const MEAL_SLOTS_BASIS =
  'The last 30 days up to yesterday. Each slot is averaged only over the days you logged something in it, so a slot you skipped on a day does not count as zero. Slots follow your own meal slots, in your order. Nothing in the app reads it.';
