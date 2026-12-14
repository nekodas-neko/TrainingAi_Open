import { z } from 'zod';
import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatKcal } from '@trainingai/shared/format/number';
import { formatKg } from '@trainingai/shared/format/units';
import { plural } from '@trainingai/shared/format/plural';
import { computeWeightRateFit } from '@trainingai/shared/health/long-term-goal-progress';
import { MIN_WEIGH_INS } from '@trainingai/shared/nutrition/adaptive-tdee';

/**
 * Weekly reality check (#4612): the last complete week and the one before, side by side. It adds no
 * formula. The trend is `computeWeightRateFit` over each week's weigh-ins (the regression slope, the app's
 * own; "trend" here means that and nothing smoother), the weigh-in floor is `MIN_WEIGH_INS`, and the days
 * come from `/api/nutrition/counted-days`, which counts calories by the rule `/api/nutrition/weekly-summary`
 * uses and marks a day complete by the rule the energy balance uses. It shows no expenditure figure: the
 * app's one maintenance estimate (`estimateMaintenance`) has gates this screen does not. Read-only; it
 * never advises a change to a target.
 */
export const WEEK_DAYS = 7;
export const REALITY_DAYS = WEEK_DAYS * 2;
/** Days marked complete a week needs before its intake is used. */
export const MIN_COMPLETE_DAYS = 4;

const n = z.number().finite();
export const countedDaysSchema = z.array(
  z
    .object({
      date: z.string(),
      isToday: z.boolean(),
      calories: n.nullable(),
      proteinG: n.nullable(),
      foodLoggingComplete: z.boolean(),
    })
    .passthrough(),
);
export type CountedDay = z.infer<typeof countedDaysSchema>[number];

/** The 14 days ending yesterday, under a key that carries the local day so a new day is read afresh. */
export const countedDaysSpec = (today: string) => ({
  path: '/api/nutrition/counted-days',
  query: { days: String(REALITY_DAYS) },
  partition: today,
  ttl: 300_000,
  schema: countedDaysSchema,
});

type BodyRow = { date: string; weightKg?: number | null };

export type WeekFigures = {
  from: string;
  to: string;
  /** Days of the week the person marked their food log complete. */
  completeDays: number;
  /** Average counted calories over the complete days; null with none. */
  avgIntakeKcal: number | null;
  weighIns: number;
  /** Change in the weight trend over the seven days, kg; null when no trend can be fitted. */
  trendKg: number | null;
  /** Why the trend is not reliable, in words about the weigh-ins only; empty when it is. */
  trendUnreliable: string;
  /** Why the intake average is not reliable, in words about the days marked complete only; empty when it is. */
  intakeUnreliable: string;
};

/** The two weeks, oldest first: the week before the last complete week, then the last complete week. */
export function weekRanges(today: string) {
  const yesterday = shiftDateStr(today, -1);
  return [
    { from: shiftDateStr(yesterday, -(2 * WEEK_DAYS - 1)), to: shiftDateStr(yesterday, -WEEK_DAYS) },
    { from: shiftDateStr(yesterday, -(WEEK_DAYS - 1)), to: yesterday },
  ] as const;
}

export function weekFigures(range: { from: string; to: string }, days: readonly CountedDay[], body: readonly BodyRow[]): WeekFigures {
  const inWeek = days.filter((d) => !d.isToday && d.date >= range.from && d.date <= range.to);
  const complete = inWeek.filter((d) => d.foodLoggingComplete);
  const counted = complete.filter((d) => d.calories !== null);
  const avgIntakeKcal = counted.length > 0 ? counted.reduce((sum, d) => sum + (d.calories as number), 0) / counted.length : null;
  const points = body.flatMap((row) => {
    const date = normalizeDateParamIso(row.date);
    const weightKg = row.weightKg;
    return date && date >= range.from && date <= range.to && typeof weightKg === 'number' && Number.isFinite(weightKg) && weightKg > 0
      ? [{ date, weightKg }]
      : [];
  });
  const fit = computeWeightRateFit(points);
  const weighIns = fit?.weighIns ?? points.length;
  const trendKg = fit ? fit.slopeKgPerDay * WEEK_DAYS : null;
  const trendUnreliable =
    weighIns < MIN_WEIGH_INS || !fit ? `only ${plural(weighIns, 'weigh-in', 'weigh-ins')} (${MIN_WEIGH_INS} needed)` : '';
  const intakeUnreliable =
    complete.length < MIN_COMPLETE_DAYS || avgIntakeKcal === null
      ? `food logging finished on ${complete.length} of ${WEEK_DAYS} days (${MIN_COMPLETE_DAYS} needed)`
      : '';
  return { ...range, completeDays: complete.length, avgIntakeKcal, weighIns, trendKg, trendUnreliable, intakeUnreliable };
}

/** The weight-trend line: the figure, or why there is none, so the reason sits beside it. */
export function trendLine(week: WeekFigures): string {
  return week.trendKg === null || week.trendUnreliable
    ? `not reliable, ${week.trendUnreliable || 'too few weigh-ins'}`
    : `${trendText(week.trendKg)} from ${plural(week.weighIns, 'weigh-in', 'weigh-ins')}`;
}

/** The intake line, the same way. */
export function intakeLine(week: WeekFigures): string {
  return week.avgIntakeKcal === null || week.intakeUnreliable
    ? `not reliable, ${week.intakeUnreliable || 'no counted days'}`
    : `${kcalText(week.avgIntakeKcal)} a day`;
}

/** "7–13 Dec" within a month, "29 Nov – 5 Dec" across two: the app's own day names, from `formatDateDisplay`. */
export function weekLabel(from: string, to: string): string {
  const start = formatDateDisplay(from, 'short');
  const end = formatDateDisplay(to, 'short');
  const [startDay, ...startMonth] = start.split(' ');
  const endMonth = end.split(' ').slice(1).join(' ');
  return startMonth.join(' ') === endMonth && startMonth.length > 0 ? `${startDay}–${end}` : `${start} – ${end}`;
}

const MINUS = '\u2212';
const signOf = (value: number, flat: boolean) => (flat ? '' : value > 0 ? '+' : MINUS);
export const kcalText = (kcal: number) => formatKcal(kcal);
/** A change in kg with its sign; a change that rounds to 0.0 has none. */
export const trendText = (kg: number) => {
  const text = formatKg(Math.abs(kg), { decimals: 1 });
  return `${signOf(kg, Math.round(Math.abs(kg) * 10) === 0)}${text}`;
};
const direction = (kg: number) => (Math.round(Math.abs(kg) * 10) === 0 ? 'held steady' : kg > 0 ? `went up ${formatKg(kg)}` : `went down ${formatKg(-kg)}`);

/** One plain sentence comparing the weeks, built only from figures that can be relied on; no advice. */
export function comparisonSentence(prior: WeekFigures, last: WeekFigures): string {
  const parts: string[] = [];
  if (last.trendKg !== null && last.weighIns >= MIN_WEIGH_INS) {
    const lastText = `Your weight trend ${direction(last.trendKg)} last week`;
    parts.push(
      prior.trendKg !== null && prior.weighIns >= MIN_WEIGH_INS
        ? `${lastText}, and it ${direction(prior.trendKg)} the week before.`
        : `${lastText}.`,
    );
  }
  if (last.avgIntakeKcal !== null && prior.avgIntakeKcal !== null && !last.intakeUnreliable && !prior.intakeUnreliable) {
    const diff = Math.round(last.avgIntakeKcal - prior.avgIntakeKcal);
    parts.push(
      Math.abs(diff) < 50
        ? 'Your logged intake was about the same as the week before.'
        : `Your logged intake was about ${kcalText(Math.abs(diff))} a day ${diff > 0 ? 'higher' : 'lower'} than the week before.`,
    );
  }
  return parts.length > 0 ? parts.join(' ') : 'There is not enough in these two weeks to compare them.';
}

export type RealityCheck = { prior: WeekFigures; last: WeekFigures; sentence: string };

export function realityCheck(today: string, days: readonly CountedDay[], body: readonly BodyRow[]): RealityCheck {
  const [priorRange, lastRange] = weekRanges(today);
  const prior = weekFigures(priorRange, days, body);
  const last = weekFigures(lastRange, days, body);
  return { prior, last, sentence: comparisonSentence(prior, last) };
}
