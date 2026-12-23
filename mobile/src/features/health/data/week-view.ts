import { formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { formatHoursMinutes, spokenDurations } from '@trainingai/shared/format/units';
import { weekDelta } from '@trainingai/shared/health/week-delta';
import { estimatedOneRmLine } from '../../workouts/logging/preferences';
import { rankedContributors } from '@trainingai/shared/health/contributor-ranking';

// Week in review wording and figures, kept out of the screen so they can be tested (#2935).

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// "5 Oct – 11 Oct 2026": both ends as day and month, the year once at the end. The week's own
// date strings are calendar days already, so nothing here goes through an instant.
export function weekRangeLabel(weekStart: string, weekEnd: string | undefined) {
  if (!weekEnd) return `${formatDateDisplay(weekStart, 'short')} ${weekStart.slice(0, 4)}`;
  return `${formatDateDisplay(weekStart, 'short')} – ${formatDateDisplay(weekEnd, 'short')} ${weekEnd.slice(0, 4)}`;
}

// "this week" only for the week that holds today. The review opens on last week, and its figures
// are that week's, so the labels name it instead of claiming it is the current one.
export function weekRelativeWord(weekStart: string, currentWeekStart: string) {
  if (weekStart === currentWeekStart) return 'this week';
  if (weekStart === shiftDateStr(currentWeekStart, -7)) return 'last week';
  return 'that week';
}

// M T W T F S S under the training bars, read from the date so a week that does not start on a
// Monday still labels its days truthfully.
export function weekdayName(date: string) {
  const [year, month, day] = date.split(/[-/]/).map(Number);
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

export function weekdayInitial(date: string) {
  return weekdayName(date)[0];
}

// A figure with its decimals kept: sleep reads "6.0", not "6". `toFixed` as the web does, so the
// text does not depend on the device locale.
export function fixedValue(value: number | null, decimals: number) {
  return value === null ? '—' : value.toFixed(decimals);
}

// The Recovery tiles of Week in review: the figure, its unit and its change on the week before.
// Sleep arrives in hours and reads "7h 18m" (#4560); both weeks are taken to whole minutes first, so
// the change is exactly the difference between the two figures on screen.
export function weekTileFigures(
  key: 'readiness' | 'sleepScore' | 'sleepHours' | 'hrv' | 'stressHighMinutes',
  week: number | null,
  priorWeek: number | null,
) {
  if (key === 'sleepHours') {
    const minutes = (hours: number | null) => (hours === null ? null : Math.round(hours * 60));
    const shown = minutes(week);
    return {
      valueText: shown === null ? '—' : formatHoursMinutes(shown),
      unit: '',
      delta: weekDelta(shown, minutes(priorWeek), { format: formatHoursMinutes }),
    };
  }
  // Rounded before the difference for the same reason: 42.4 on 43.6 shows 42 and 44, so it is down 2.
  const whole = (value: number | null) => (value === null ? null : Math.round(value));
  const unit = key === 'hrv' ? 'ms' : key === 'stressHighMinutes' ? 'min' : '';
  return {
    valueText: fixedValue(week, 0),
    unit,
    delta: weekDelta(whole(week), whole(priorWeek), {
      unit: unit === 'min' ? ' min' : unit,
      higherIsBetter: key !== 'stressHighMinutes',
    }),
  };
}

// How a screen reader says a tile's figure or change. Hours and minutes go first, so the short
// minutes left over ("↑ 24m") are not taken for metres.
export function spokenTileText(text: string) {
  return spokenDurations(text).replace(/(\d+)m\b/g, (_, m) => spokenDurations(`${m} min`));
}

// The week's weighted sets per muscle for the body map and bars. The recap carries no program
// target, so the figure draws the generic minimum; a half set is a real number, so one decimal.
export function weekMuscleRows(muscleSets: readonly { muscle: string; sets: number }[]) {
  return muscleSets.map((row) => ({
    muscle: row.muscle,
    sets: Math.round(row.sets * 10) / 10,
    target: null,
  }));
}

// Which contributor scores lowest, for the "Weakest: HRV" line. The ranking is the web's
// (`rankedContributors`). Learning factors carry a neutral placeholder, not a measurement, so they
// are left out before it runs.
export function weakestFactor(
  factors: readonly { key: string; label: string; score: number | null | undefined; provisional?: boolean }[],
) {
  const measured = Object.fromEntries(
    factors.filter((f) => !f.provisional && f.score != null).map((f) => [f.key, f.score]),
  );
  const [worst] = rankedContributors(measured);
  return factors.find((f) => f.key === worst?.[0])?.label ?? null;
}

// The Training card's headline pair (week-detail-content.tsx): the big figure, and "kg over N
// sessions" beside it on the same line.
export function trainingHeadline(volumeKg: number, sessions: number) {
  return {
    value: formatCount(volumeKg),
    caption: `kg over ${sessions} session${sessions === 1 ? '' : 's'}`,
  };
}

// The training chart's y labels (week-volume-chart.tsx): thousands of kg, "4k" / "2k", with the
// baseline a bare "0". Under 1,000 the number stays as it is, so 250 / 500 / 750 are not "0k" / "1k".
export function volumeTickLabel(value: number) {
  return value === 0 ? '0' : value < 1000 ? String(value) : `${Math.round(value / 1000)}k`;
}

// "Your week", one line per point (#4143). The shared builder writes every point as "• …"; run
// together they read as one paragraph with a "•" in the middle of lines. Headings are dropped and
// a list marker of any kind is normalised to the "- " the markdown view draws as its own bullet row.
export function digestLines(digest: string) {
  return digest
    .split(/\r?\n/)
    .filter((line) => !/^\s*#{1,6}\s/.test(line))
    .map((line) => line.replace(/^\s*[-*•]\s+/, '- ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * `description` already opens with the exercise name, which the row shows on its left. A weighted
 * record's figure is read again from the raw estimate in the lift's unit, through the same helper
 * the Year screen uses, so one lift reads one way on both (#4345). A bodyweight record ("7 RM") keeps
 * the server's words.
 */
export function prDetail(
  pr: { exerciseName: string; description: string; estimated1rm?: number },
  unit: 'kg' | 'lb' = 'kg',
) {
  const detail = pr.description.startsWith(pr.exerciseName)
    ? pr.description.slice(pr.exerciseName.length).trim()
    : pr.description;
  if (pr.estimated1rm != null && /\d ?kg est\. 1RM$/.test(pr.description)) {
    return estimatedOneRmLine(pr.estimated1rm, 'weighted', unit) ?? detail;
  }
  return detail;
}
