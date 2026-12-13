import { normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import { formatPace, pacesFromVdot, predictRaceTime, vdotFromRace } from '@trainingai/shared/health/vdot';
import { activityHistorySpec } from '../../health/data/models';
import { formatDuration } from '../../../shared/hooks/format-duration';

/**
 * Race times and paces (#4612). The app already holds both formulas in `health/vdot.ts` (Riegel's
 * endurance law for the race times, Daniels' VDOT for the training paces) and nothing on the phone shows
 * them, so this reads them and adds no formula. The runs are the last 90 days of activity logs, under a
 * key of their own (Health keeps the 30-day copy).
 */
export const RACE_DAYS = 90;
/** Under this a run is a warm-up jog, too short to say anything about a 5 km. */
export const MIN_RUN_KM = 2;
/** Faster than 2:30 a km is a GPS glitch, not a run; a VDOT over 85 is beyond any runner. */
export const MIN_PACE_SEC_PER_KM = 150;
export const MAX_VDOT = 85;

export const raceRunsSpec = { ...activityHistorySpec, query: { days: String(RACE_DAYS) }, ttl: 300_000 };

type Log = {
  date: string;
  activityType: string;
  durationMin?: number | null;
  distanceKm?: number | null;
  avgPaceSecPerKm?: number | null;
};

export type BestRun = { date: string; distanceKm: number; timeSec: number; vdot: number };

/** A run with a distance and a time, long enough to count and inside the 90 local days. */
function usableRun(log: Log, today: string): BestRun | 'implausible' | null {
  if (log.activityType !== 'run') return null;
  const date = normalizeDateParamIso(log.date);
  if (!date || date > today || date < shiftDateStr(today, -(RACE_DAYS - 1))) return null;
  const km = log.distanceKm;
  if (typeof km !== 'number' || !Number.isFinite(km) || km < MIN_RUN_KM) return null;
  const minutes = log.durationMin;
  const timeSec =
    typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0
      ? minutes * 60
      : typeof log.avgPaceSecPerKm === 'number' && log.avgPaceSecPerKm > 0
        ? km * log.avgPaceSecPerKm
        : null;
  if (timeSec === null) return null;
  const vdot = vdotFromRace(km * 1000, timeSec);
  if (vdot === null) return null;
  if (timeSec / km < MIN_PACE_SEC_PER_KM || vdot > MAX_VDOT) return 'implausible';
  return { date, distanceKm: km, timeSec, vdot };
}

/** The run with the highest VDOT: the best effort relative to its distance, not simply the fastest or longest; and how many runs were left out as implausible. */
export function bestRunAndSkipped(logs: readonly Log[], today: string): { best: BestRun | null; skipped: number } {
  let best: BestRun | null = null;
  let skipped = 0;
  for (const log of logs) {
    const run = usableRun(log, today);
    if (run === 'implausible') skipped += 1;
    else if (run && (!best || run.vdot > best.vdot)) best = run;
  }
  return { best, skipped };
}

/** Null with none. */
export function bestRecentRun(logs: readonly Log[], today: string): BestRun | null {
  return bestRunAndSkipped(logs, today).best;
}

export const RACES = [
  { key: '5k', label: '5 km', metres: 5000 },
  { key: '10k', label: '10 km', metres: 10_000 },
  { key: 'half', label: 'Half marathon', metres: 21_097.5 },
] as const;

/** The paces Daniels' VDOT prescribes, with the effort each is for. */
export const ZONES = [
  { key: 'easySecPerKm', label: 'Easy', effort: 'Conversational' },
  { key: 'marathonSecPerKm', label: 'Marathon', effort: 'Steady, race effort' },
  { key: 'thresholdSecPerKm', label: 'Threshold', effort: 'Comfortably hard' },
  { key: 'intervalSecPerKm', label: 'Interval', effort: 'Hard, 3 to 5 minute reps' },
  { key: 'repetitionSecPerKm', label: 'Repetition', effort: 'Fast, short reps' },
] as const;

export type RaceTimes =
  | { kind: 'none'; message: string }
  | {
      kind: 'ready';
      run: BestRun;
      runText: string;
      /** Say so on screen when runs were left out as implausible; empty otherwise. */
      skippedNote: string;
      runText2?: never;
      races: { key: string; label: string; time: string; pace: string }[];
      zones: { key: string; label: string; effort: string; pace: string }[];
    };

export const NO_RUN_MESSAGE = `No run of ${MIN_RUN_KM} km or more with a time in the last ${RACE_DAYS} days, so there is no figure to show. A run you record, or one that syncs in, will bring them in.`;

/** The screen's figures, or the words for why there are none. Distances are kilometres, as the whole app's are. */
export function raceTimes(logs: readonly Log[], today: string): RaceTimes {
  const { best: run, skipped } = bestRunAndSkipped(logs, today);
  const skippedNote =
    skipped > 0
      ? `${plural(skipped, 'run', 'runs')} left out as implausible (faster than ${formatPace(MIN_PACE_SEC_PER_KM)} or a VDOT above ${MAX_VDOT}), most likely a GPS error.`
      : '';
  if (!run) return { kind: 'none', message: skippedNote ? `${NO_RUN_MESSAGE} ${skippedNote}` : NO_RUN_MESSAGE };
  const paces = pacesFromVdot(run.vdot);
  return {
    kind: 'ready',
    run,
    skippedNote,
    runText: `${formatDistanceKm(run.distanceKm)} in ${formatDuration(Math.round(run.timeSec))}, ${formatPace(run.timeSec / run.distanceKm)}`,
    races: RACES.flatMap((race) => {
      const seconds = predictRaceTime(run.distanceKm * 1000, run.timeSec, race.metres);
      return seconds === null
        ? []
        : [{ key: race.key, label: race.label, time: formatDuration(seconds), pace: formatPace(seconds / (race.metres / 1000)) }];
    }),
    zones: ZONES.map((zone) => ({ key: zone.key, label: zone.label, effort: zone.effort, pace: formatPace(paces[zone.key]) })),
  };
}

export const RACE_METHOD =
  'Race times use Riegel’s formula from your best recent run: a time grows with distance to the power 1.06. Zone paces use Daniels’ VDOT, worked out from that same run. Both assume that run was a hard effort, so an easy run gives times slower than you could race. Estimates, not a plan: nothing in your training changes.';
