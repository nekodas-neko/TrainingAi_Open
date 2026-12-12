import { bodySchema, type BodyData, type BodyRow } from './models.ts';

/**
 * #4528. `/api/body-metadata` names the reads it could not make for an answer (`degraded`). Each read
 * can lower only some of the answer's figures, so a marked answer keeps the held good value for those
 * and takes everything else from the new answer. This is the one place that says which.
 *
 * Taken from the route (`app/api/body-metadata/route.ts`), read by read:
 * - `top`: figures at the top of the answer.
 * - `today`: fields of today's row only (the route rebuilds that row from the day's food).
 * - `row`: fields of today's row and of every `recent` row.
 * - `week`: fields of `weekToDate`.
 *
 * A name missing here is one the server added after this phone was built: it could lower anything, so
 * the whole held copy stands. `tests/held-body-4528.test.ts` fails when the route names a read this
 * table lacks.
 */
type Figures = {
  top?: readonly string[];
  today?: readonly string[];
  row?: readonly string[];
  week?: readonly ('steps' | 'calories')[];
};
const ENERGY = 'activeEnergyKcalToday';
export const READ_FIGURES: Readonly<Record<string, Figures>> = {
  // The week's calories too: without the day's food logs the route counts a meal that was both answered
  // "estimated" and logged twice, so the week comes back too high. An older figure beats an inflated one.
  food: { today: ['calories', 'protein', 'carb', 'fat'], week: ['calories'] },
  'weekly food': { week: ['calories'] },
  // Indoor (treadmill) steps are folded into the day's, the recent rows' and the week's steps.
  activity: { top: [ENERGY], row: ['steps', 'deviceSteps'], week: ['steps'] },
  workouts: { top: [ENERGY] },
  'heart rate': { top: [ENERGY] },
  movement: { top: [ENERGY] },
  // The weight behind the energy estimate comes from this read too.
  'weight history': {
    top: [ENERGY, 'latestWeightKg', 'latestWeightDate', 'weightTrend', 'measuredLatest', 'measuredOverview'],
  },
  'body fat': { top: ['bodyFatCalibration'], row: ['bodyFatCorrected', 'bodyFatIsCorrected'] },
  'meal estimates': { today: ['calories'], week: ['calories'] },
};
/**
 * Figures that only grow through a day (steps, the burn). A failed read can only leave part of them
 * out, so the newer answer is still right whenever it is the larger: a walk or a workout since the good
 * copy shows at once, and the held value stands only where the new one fell below it.
 */
const GROWS = new Set([ENERGY, 'steps', 'deviceSteps']);
function keep(field: string, held: unknown, fresh: unknown): unknown {
  if (!GROWS.has(field) || typeof held !== 'number') return held;
  return typeof fresh === 'number' && fresh > held ? fresh : held;
}

/** The corrected figure belongs to one reading: only kept for a row whose reading is the held one. */
const CORRECTED = new Set(['bodyFatCorrected', 'bodyFatIsCorrected']);

export function knowsEveryRead(names: readonly string[]) {
  return names.every((name) => Object.hasOwn(READ_FIGURES, name));
}

type Loose = Record<string, unknown>;

function mergeRow(
  fresh: BodyRow | null | undefined,
  held: BodyRow | null | undefined,
  fields: readonly string[],
): BodyRow | null {
  if (!held || (fresh && fresh.date !== held.date)) return fresh ?? null;
  const out: Loose = { ...(fresh ?? bodySchema.parse({ date: held.date })) };
  const sameReading = (fresh?.bodyFat ?? null) === (held.bodyFat ?? null);
  let kept = false;
  for (const field of fields) {
    if (CORRECTED.has(field) && !sameReading) continue;
    out[field] = keep(field, (held as Loose)[field], (fresh as Loose | null | undefined)?.[field]);
    kept ||= (held as Loose)[field] != null;
  }
  // A held figure does not conjure a row the new answer has none of, unless it holds a value.
  return fresh || kept ? (out as BodyRow) : null;
}

/**
 * The marked `fresh` answer with the figures behind its named reads taken from `held`, a good copy of
 * the same day. `held` already carries the person's own acknowledged changes (see `HealthStore`).
 * With a name this phone does not know, the whole held copy stands (still carrying the mark).
 */
export function holdFigures(fresh: BodyData, held: BodyData): BodyData {
  const names = fresh.degraded ?? [];
  if (!knowsEveryRead(names)) return { ...held, degraded: names };
  const figures = names.map((name) => READ_FIGURES[name]);
  const all = (pick: (figure: Figures) => readonly string[] | undefined) => [
    ...new Set(figures.flatMap((figure) => pick(figure) ?? [])),
  ];
  const out: Loose = { ...fresh };
  for (const key of all((figure) => figure.top)) out[key] = keep(key, (held as Loose)[key], (fresh as Loose)[key]);
  const rowFields = all((figure) => figure.row);
  const todayFields = [...rowFields, ...all((figure) => figure.today)];
  if (todayFields.length) out.today = mergeRow(fresh.today, held.today, todayFields);
  if (rowFields.length) {
    out.recent = fresh.recent.map((row) =>
      mergeRow(row, held.recent.find((other) => other.date === row.date), rowFields) ?? row,
    );
  }
  const weekFields = all((figure) => figure.week);
  if (weekFields.length && fresh.weekToDate && held.weekToDate) {
    const week: Loose = { ...fresh.weekToDate };
    for (const field of weekFields) {
      week[field] = keep(field, (held.weekToDate as Loose)[field], (fresh.weekToDate as Loose)[field]);
    }
    out.weekToDate = week;
  }
  return out as BodyData;
}
