/**
 * Strength standards: how a lift's estimated one-rep max compares with body weight.
 *
 * SOURCE. Strength Level, "Strength Standards" for each lift (https://strengthlevel.com/strength-standards),
 * the "Bodyweight Ratio" table for men and for women, read on 2026-12-12. Each number is the one-rep max
 * as a multiple of body weight at which Strength Level calls a lifter Beginner, Novice, Intermediate,
 * Advanced and Elite, derived by them from their users' logged lifts. Pages used:
 * bench-press, squat, deadlift, shoulder-press (matched here to the overhead press) and bent-over-row
 * (matched here to the barbell row), each at https://strengthlevel.com/strength-standards/<lift>/kg.
 *
 * A comparison, not a score: nothing in the app reads these levels (not readiness, not plans, not any
 * other score). Never add a number here that is not in the source; a lift without a published row has
 * no standard and is not shown.
 */

export type StrengthLevelName = 'Beginner' | 'Novice' | 'Intermediate' | 'Advanced' | 'Elite';
export const STRENGTH_LEVELS: readonly StrengthLevelName[] = ['Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite'];

export type StandardsSex = 'male' | 'female';

/** The five thresholds, as one-rep max ÷ body weight, in the order of `STRENGTH_LEVELS`. */
type Ratios = readonly [number, number, number, number, number];

export type StrengthLift = 'squat' | 'bench-press' | 'deadlift' | 'overhead-press' | 'barbell-row';

type Standard = { label: string; male: Ratios; female: Ratios; names: readonly string[] };

export const STRENGTH_STANDARDS: Record<StrengthLift, Standard> = {
  squat: {
    label: 'Squat',
    male: [0.75, 1.25, 1.75, 2.25, 2.75],
    female: [0.5, 0.75, 1.25, 1.75, 2.25],
    names: ['squat', 'back squat', 'barbell squat', 'barbell back squat'],
  },
  'bench-press': {
    label: 'Bench press',
    male: [0.5, 1.0, 1.25, 1.5, 2.0],
    female: [0.3, 0.5, 0.75, 1.1, 1.45],
    names: ['bench press', 'barbell bench press', 'flat bench press', 'flat barbell bench press'],
  },
  deadlift: {
    label: 'Deadlift',
    male: [1.0, 1.5, 2.0, 2.5, 3.25],
    female: [0.75, 1.0, 1.5, 2.0, 2.5],
    names: ['deadlift', 'conventional deadlift', 'barbell deadlift'],
  },
  'overhead-press': {
    label: 'Overhead press',
    male: [0.35, 0.55, 0.8, 1.05, 1.35],
    female: [0.2, 0.35, 0.5, 0.7, 0.95],
    names: ['overhead press', 'barbell overhead press', 'shoulder press', 'barbell shoulder press', 'military press', 'standing overhead press'],
  },
  'barbell-row': {
    label: 'Barbell row',
    male: [0.5, 0.75, 1.0, 1.5, 1.75],
    female: [0.3, 0.45, 0.7, 0.95, 1.25],
    names: ['barbell row', 'bent over row', 'bent-over row', 'bent over barbell row', 'barbell bent over row'],
  },
};

export const STRENGTH_LIFTS = Object.keys(STRENGTH_STANDARDS) as StrengthLift[];

const normalised = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

/** The lift an exercise name is, or null when it is no lift with a published standard. An exact name only: a front squat or an incline press is a different lift. */
export function strengthLiftForName(name: string): StrengthLift | null {
  const wanted = normalised(name);
  return STRENGTH_LIFTS.find((lift) => STRENGTH_STANDARDS[lift].names.includes(wanted)) ?? null;
}

export type StrengthLevelResult = {
  lift: StrengthLift;
  /** Body weight multiples this result was judged by. */
  ratio: number;
  /** The highest level reached, or null while under the Beginner multiple. */
  level: StrengthLevelName | null;
  /** The level after it, with the one-rep max (kg) that reaches it and how far along the way the lifter is (0 to 1). Null at Elite. */
  next: { level: StrengthLevelName; targetKg: number; progress: number } | null;
};

/**
 * The level of a lift: the highest whose multiple the one-rep max reaches (a lift exactly at a threshold
 * has that level). Null when the lift has no published standard or either number is not a positive,
 * finite number: a missing body weight or lift is not a level.
 */
export function strengthLevel(
  lift: StrengthLift | null,
  sex: StandardsSex,
  oneRmKg: number,
  bodyweightKg: number,
): StrengthLevelResult | null {
  if (!lift || !(lift in STRENGTH_STANDARDS)) return null;
  if (!Number.isFinite(oneRmKg) || oneRmKg <= 0 || !Number.isFinite(bodyweightKg) || bodyweightKg <= 0) return null;
  const ratios = STRENGTH_STANDARDS[lift][sex];
  const ratio = oneRmKg / bodyweightKg;
  let reached = -1;
  ratios.forEach((threshold, index) => {
    if (ratio >= threshold) reached = index;
  });
  const nextIndex = reached + 1;
  const next =
    nextIndex < ratios.length
      ? (() => {
          const from = reached < 0 ? 0 : ratios[reached];
          const progress = Math.min(1, Math.max(0, (ratio - from) / (ratios[nextIndex] - from)));
          return { level: STRENGTH_LEVELS[nextIndex], targetKg: ratios[nextIndex] * bodyweightKg, progress };
        })()
      : null;
  return { lift, ratio, level: reached < 0 ? null : STRENGTH_LEVELS[reached], next };
}

/** The standards table to use: the account's recorded sex when it is male or female, otherwise the answer kept on the phone, otherwise none (ask). */
export function standardsSex(profileSex: string | null | undefined, phoneAnswer: string | null | undefined): StandardsSex | null {
  for (const value of [profileSex, phoneAnswer]) if (value === 'male' || value === 'female') return value;
  return null;
}
