/**
 * When the Nutrition day may draw its content. Only the phone's own nutrition state gates it:
 * the day's supplements, which today's screen reads from the on-device store. The four server
 * reads (energy, plans, weekly, adherence) fill their own cards in place and never hold the
 * food log back (#4343).
 */
export function nutritionDayReady(input: {
  date: string;
  today: string;
  loaded: readonly string[];
  errors: Readonly<Record<string, unknown>>;
}): boolean {
  if (input.date !== input.today) {
    return true;
  }
  const key = 'supplements:' + input.date;
  return input.loaded.includes(key) || !!input.errors[key];
}
