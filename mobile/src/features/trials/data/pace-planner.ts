import { readStored } from './damaged';
import { z } from 'zod';
import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import { formatPace } from '@trainingai/shared/health/vdot';
import {
  KM_PER_MILE,
  MAX_PLAN_DISTANCE_KM,
  MIN_PLAN_DISTANCE_KM,
  parseClock,
  solvePace,
  unitLengthKm,
  unitWord,
  type GivenFigure,
  type PaceFigures,
  type PaceUnit,
} from '@trainingai/shared/running/pace-plan';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { parseDecimalInput } from '../../../shared/decimal-input.ts';
import { RACE_DAYS, raceTimes, MIN_PACE_SEC_PER_KM } from './race-trial';

/**
 * Run pace planner (#4816): a calculator. A distance and one of a goal time, a pace or a speed give the other two
 * (the arithmetic is `running/pace-plan.ts`), with a split table and a slower-start option, and beside it for
 * reference only the pace of the last 3 runs of about that length and the zone paces Race times shows. Nothing is
 * written but the last distance, kept on this phone under the account's key and never sent.
 */
export const PLANNER_KEY = 'trials.pace-planner.v1';
/** A run is "about that length" within a quarter of the distance either way. */
export const SIMILAR_RUN_SHARE = 0.25;
export const REFERENCE_RUNS = 3;

export type PlannerState = { distanceKm: number | null };
export const emptyPlanner = (): PlannerState => ({ distanceKm: null });

const schema = z.object({
  distanceKm: z.number().finite().min(MIN_PLAN_DISTANCE_KM).max(MAX_PLAN_DISTANCE_KM).nullable().catch(null),
});

export function parsePlanner(raw: string | null): PlannerState {
  if (!raw) return emptyPlanner();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyPlanner();
    const result = schema.safeParse(parsed);
    return result.success ? { distanceKm: result.data.distanceKm } : emptyPlanner();
  } catch {
    return emptyPlanner();
  }
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readPlanner(storage: ScopedStorage): Promise<PlannerState> {
  return readStored(storage, PLANNER_KEY, parsePlanner, undefined, (v) => JSON.stringify(v));
}
export const savePlanner = (storage: ScopedStorage, value: PlannerState) => storage.set(PLANNER_KEY, JSON.stringify(value));

export type GivenKind = GivenFigure['kind'];
export const GIVEN_LABEL: Record<GivenKind, string> = { time: 'Goal time', pace: 'Pace', speed: 'Speed' };

/** A typed distance in a unit, as kilometres, or a plain-words reason it is not one. */
export function distanceFromInput(text: string, unit: PaceUnit): { km: number } | { error: string } {
  const value = parseDecimalInput(text);
  const km = value === null ? null : value * unitLengthKm(unit);
  if (km === null || !Number.isFinite(km) || km < MIN_PLAN_DISTANCE_KM - 1e-9 || km > MAX_PLAN_DISTANCE_KM + 1e-9) {
    const low = unit === 'mi' ? (MIN_PLAN_DISTANCE_KM / KM_PER_MILE).toFixed(2) : String(MIN_PLAN_DISTANCE_KM);
    const high = unit === 'mi' ? (MAX_PLAN_DISTANCE_KM / KM_PER_MILE).toFixed(0) : String(MAX_PLAN_DISTANCE_KM);
    return { error: `Enter a distance from ${low} to ${high} ${unit === 'mi' ? 'miles' : 'km'}.` };
  }
  return { km };
}

/** The typed time, pace (per the unit chosen) or speed (km/h) as a figure, or a reason it is not one. */
export function givenFromInput(kind: GivenKind, text: string, unit: PaceUnit): { given: GivenFigure } | { error: string } {
  if (kind === 'speed') {
    const kmh = parseDecimalInput(text);
    return kmh !== null && kmh > 0 ? { given: { kind, kmh } } : { error: 'Enter a speed in km/h, for example 11.5.' };
  }
  const sec = parseClock(text);
  if (sec === null) {
    return { error: kind === 'time' ? 'Enter a time as 52:00 or 1:05:30, or minutes.' : `Enter a pace per ${unitWord(unit)} as 5:12.` };
  }
  return { given: kind === 'time' ? { kind, sec } : { kind, secPerKm: sec / unitLengthKm(unit) } };
}

export type PlannerResult = { figures: PaceFigures } | { error: string } | null;

/** Both inputs together. Nothing typed yet is null, not an error; a value that cannot be a plan says why. */
export function plan(distanceText: string, kind: GivenKind, valueText: string, unit: PaceUnit): PlannerResult {
  if (distanceText.trim() === '' || valueText.trim() === '') return null;
  const distance = distanceFromInput(distanceText, unit);
  if ('error' in distance) return distance;
  const given = givenFromInput(kind, valueText, unit);
  if ('error' in given) return given;
  const figures = solvePace(distance.km, given.given);
  return figures ? { figures } : { error: 'That works out to a pace no one runs. Check the time, pace or speed.' };
}

type Log = {
  date: string;
  activityType: string;
  durationMin?: number | null;
  distanceKm?: number | null;
  avgPaceSecPerKm?: number | null;
};

export type ReferenceRun = { date: string; distanceKm: number; paceSecPerKm: number; text: string };

/** The last 3 runs of the 90 days within a quarter of `distanceKm`, newest first, with the pace of each. A pace faster than Race times' GPS limit is left out. */
export function referenceRuns(logs: readonly Log[], distanceKm: number, today: string): ReferenceRun[] {
  const from = shiftDateStr(today, -(RACE_DAYS - 1));
  const runs: ReferenceRun[] = [];
  for (const log of logs) {
    if (log.activityType !== 'run') continue;
    const date = normalizeDateParamIso(log.date);
    const km = log.distanceKm;
    if (!date || date < from || date > today || typeof km !== 'number' || !Number.isFinite(km) || km <= 0) continue;
    if (Math.abs(km - distanceKm) > SIMILAR_RUN_SHARE * distanceKm) continue;
    const minutes = log.durationMin;
    const pace =
      typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0
        ? (minutes * 60) / km
        : typeof log.avgPaceSecPerKm === 'number' && log.avgPaceSecPerKm > 0
          ? log.avgPaceSecPerKm
          : null;
    if (pace === null || !Number.isFinite(pace) || pace < MIN_PACE_SEC_PER_KM) continue;
    runs.push({ date, distanceKm: km, paceSecPerKm: pace, text: `${formatDateDisplay(date, 'short')}, ${formatDistanceKm(km)}, ${formatPace(pace)}` });
  }
  return runs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, REFERENCE_RUNS);
}

export type Reference = {
  runs: ReferenceRun[];
  runsText: string;
  zones: { key: string; label: string; pace: string }[];
  zonesText: string;
  /** Both read for TalkBack. */
  label: string;
};

/** The reference beside the plan: recent paces at about the distance, and the zone paces; each says when it has none. */
export function reference(logs: readonly Log[], distanceKm: number, today: string): Reference {
  const runs = referenceRuns(logs, distanceKm, today);
  const race = raceTimes(logs, today);
  const zones = race.kind === 'ready' ? race.zones.map((z) => ({ key: z.key, label: z.label, pace: z.pace })) : [];
  const runsText =
    runs.length === 0
      ? `No run of about ${formatDistanceKm(distanceKm)} in the last ${RACE_DAYS} days.`
      : `Your last ${runs.length === 1 ? 'run' : `${runs.length} runs`} of about that length: ${runs.map((r) => r.text).join('; ')}.`;
  const zonesText = zones.length === 0 ? `No zone paces: no run of 2 km or more in the last ${RACE_DAYS} days.` : `Zone paces: ${zones.map((z) => `${z.label} ${z.pace}`).join(', ')}.`;
  return { runs, runsText, zones, zonesText, label: `${runsText} ${zonesText}` };
}

export const PLANNER_NOTE =
  'This is arithmetic on the numbers you type: it predicts nothing and plans nothing for you. The paces beside it are for reference only. Only the last distance is kept, on this phone only, and it stays when this Trial is switched off.';
