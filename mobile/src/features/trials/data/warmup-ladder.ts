import { readStored } from './damaged';
import { z } from 'zod';
import { weightStepFor } from '@trainingai/shared/workout/load-rounding';
import { plural } from '@trainingai/shared/format/plural';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { PLATE_SETS, parseEntered, plateLoad, platesLine, weightText, type PlateUnit } from './plates-trial.ts';

/**
 * Warm-up ladder (#4788): the warm-up sets before a working weight, as a percent of it and a number of
 * reps, each weight rounded to the bar and plates the Plate loader Trial holds. It is a calculator: it
 * writes nothing to a workout and changes no plan. The ladder is the person's to change, and is kept on
 * this phone under the account's key (and survives switching the Trial off).
 *
 * Rounding is to the nearest load a pair of plates can make (`weightStepFor` for a barbell: 2.5 kg, and
 * 5 lb to match), never below the empty bar. `mroundStep` is not used: it clamps to 5 to 250 kg, which would
 * cut a heavy working weight, and its range is kilograms only.
 */
export const LADDER_KEY = 'trials.warmup-ladder.v1';
export const MAX_STEPS = 8;
export const PERCENT_MIN = 10;
export const PERCENT_MAX = 100;
export const REPS_MIN = 1;
export const REPS_MAX = 30;

export type Step = { percent: number; reps: number };
export const DEFAULT_LADDER: readonly Step[] = [
  { percent: 40, reps: 8 },
  { percent: 60, reps: 5 },
  { percent: 75, reps: 3 },
  { percent: 90, reps: 1 },
];
export const defaultLadder = (): Step[] => DEFAULT_LADDER.map((step) => ({ ...step }));

const stepSchema = z.object({
  percent: z.number().int().min(PERCENT_MIN).max(PERCENT_MAX),
  reps: z.number().int().min(REPS_MIN).max(REPS_MAX),
});

/** What is on the phone, or the default ladder when nothing valid is: a damaged ladder never reaches a weight. */
export function parseLadder(raw: string | null): Step[] {
  if (!raw) return defaultLadder();
  try {
    const parsed = z.array(stepSchema).min(1).max(MAX_STEPS).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : defaultLadder();
  } catch {
    return defaultLadder();
  }
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readLadder(storage: ScopedStorage): Promise<Step[]> {
  return readStored(storage, LADDER_KEY, parseLadder, undefined, (v) => JSON.stringify(v));
}
export const saveLadder = (storage: ScopedStorage, steps: Step[]) => storage.set(LADDER_KEY, JSON.stringify(steps));

export type StepDraft = { percent: string; reps: string };
export const draftsFrom = (steps: readonly Step[]): StepDraft[] => steps.map((s) => ({ percent: String(s.percent), reps: String(s.reps) }));

/** The typed rows as steps, or null while any row is unfinished or out of range (the saved ladder stays as it was). */
export function ladderFromDrafts(drafts: readonly StepDraft[]): Step[] | null {
  if (drafts.length < 1 || drafts.length > MAX_STEPS) return null;
  const steps = drafts.map((d) => ({ percent: Number(d.percent.trim()), reps: Number(d.reps.trim()) }));
  const parsed = z.array(stepSchema).safeParse(
    steps.map((s, i) => (/^\d{1,3}$/.test(drafts[i].percent.trim()) && /^\d{1,2}$/.test(drafts[i].reps.trim()) ? s : { percent: Number.NaN, reps: Number.NaN })),
  );
  return parsed.success ? parsed.data : null;
}

export const LADDER_RANGE_TEXT = `Each row needs a percent from ${PERCENT_MIN} to ${PERCENT_MAX} and reps from ${REPS_MIN} to ${REPS_MAX}, as whole numbers.`;

/** A working weight typed in the unit shown: above 0 and up to 1000. */
export const parseWorking = parseEntered;

export type LadderRow = {
  key: string;
  percent: number;
  reps: number;
  /** The load after rounding, in the shown unit; never below the empty bar. */
  weight: number;
  /** True when the percent came to less than the empty bar, so the bar itself is the set. */
  barOnly: boolean;
  plates: string;
  title: string;
  value: string;
  label: string;
};

export type Ladder =
  | { kind: 'rows'; rows: LadderRow[]; summary: string }
  | { kind: 'too-light'; message: string };

const stepOf = (unit: PlateUnit) => (unit === 'kg' ? weightStepFor(['barbell']) : weightStepFor(['barbell']) * 2);

/** The warm-up sets for a working weight, on a bar of `bar`, in `unit`. At or below the empty bar there is nothing to warm up with. */
export function warmupLadder(working: number, unit: PlateUnit, bar: number, steps: readonly Step[]): Ladder {
  if (!(working > bar)) {
    return { kind: 'too-light', message: `That is not more than the empty bar, ${weightText(bar, unit)}, so there are no warm-up sets to build.` };
  }
  const step = stepOf(unit);
  const rows = steps.map((s, index): LadderRow => {
    const raw = (working * s.percent) / 100;
    const barOnly = raw < bar;
    // The epsilon keeps an exact half step from rounding on a binary hair.
    const weight = barOnly ? bar : Math.round(raw / step + 1e-9) * step;
    const load = plateLoad(weight, unit, bar);
    const plates = load ? platesLine(load, unit) : 'No plates, the bar alone';
    const title = `${s.percent}% × ${s.reps}`;
    return {
      key: `${index}-${s.percent}-${s.reps}`,
      percent: s.percent,
      reps: s.reps,
      weight,
      barOnly,
      plates,
      title,
      value: weightText(weight, unit),
      label: `${s.percent} percent, ${plural(s.reps, 'rep', 'reps')}: ${weightText(weight, unit)}${barOnly ? ', the empty bar' : ''}. Plates per side: ${plates}`,
    };
  });
  return { kind: 'rows', rows, summary: steps.map((s) => `${s.percent}% × ${s.reps}`).join(', ') };
}

export const LADDER_NOTE =
  'Each weight is the percent of your working weight, rounded to the nearest load your bar and plates can make, and never below the empty bar. The plate set is the common default named above. It is a calculator: nothing is added to a workout and nothing in your plan changes.';
export const LADDER_LOCAL_NOTE =
  'Your ladder is kept on this phone only. It is not sent anywhere and is lost if the app is reinstalled. Turning this Trial off keeps it.';
export { PLATE_SETS };
