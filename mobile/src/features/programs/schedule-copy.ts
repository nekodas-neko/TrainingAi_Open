/** One plain line under the schedule picker saying what the chosen mode does (#4361). */
export type ScheduleMode = 'auto' | 'rotation' | 'weekly' | 'ai';

export function scheduleModeLine(mode: ScheduleMode, restAfter?: number): string {
  switch (mode) {
    case 'auto':
      return 'Sessions come up in order, with a rest day after you finish them all.';
    case 'rotation':
      return restAfter === 1
        ? 'Train one session, then take a rest day, and repeat.'
        : `Train ${restAfter ?? 3} sessions in a row, then take a rest day, and repeat.`;
    case 'weekly':
      return 'You train on the days you tick, and the other days are rest days.';
    case 'ai':
      return 'Each day the app picks the session or a rest day from how recovered you are.';
  }
}
