import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import { formatDuration } from '../../../shared/hooks/format-duration';
import { MIN_PACE_SEC_PER_KM, RACE_DAYS, raceRunsSpec } from './race-trial';

/**
 * Best-efforts ladder (#4754). Race times predicts from one best run; this shows what was achieved: the fastest
 * 1 km and 5 km inside any run (`activity_logs.best_efforts`, worked out once when a run's route is saved by
 * `computeBestEfforts`), as the bests set over time. The runs are the 90 days Race times reads, under the same saved
 * view, so turning one off while the other is on keeps it. The ring and the route record only these two distances:
 * there is no mile or 10 km effort to read, and nothing here estimates one.
 */
export const BEST_EFFORT_DAYS = RACE_DAYS;
export const bestEffortRunsSpec = raceRunsSpec;

export const RUNGS = [
  { key: '1km', label: '1 km', km: 1 },
  { key: '5km', label: '5 km', km: 5 },
] as const;

type Log = {
  date: string;
  activityType: string;
  distanceKm?: number | null;
  bestEfforts?: unknown;
};

export type Step = { date: string; timeSec: number; runKm: number | null; text: string };
export type Rung = {
  key: string;
  label: string;
  /** Runs in the window that recorded this effort. */
  efforts: number;
  best: Step | null;
  /** True when the best was set this month and beat an earlier effort from before it. */
  newThisMonth: boolean;
  /** Every best as it was set, oldest first. */
  steps: Step[];
  /** The one TalkBack stop: what it is and how many, then each figure. */
  spoken: string;
  lines: string[];
  count: string;
};

const stepText = (step: Omit<Step, 'text'>) =>
  `${formatDuration(step.timeSec)} · ${formatDateDisplay(step.date, 'short')}${step.runKm === null ? '' : ` · ${formatDistanceKm(step.runKm)} run`}`;

/** The efforts a run recorded, one per distance, leaving out an absent, non-numeric or impossible one (faster than a GPS glitch allows). */
function effortOf(log: Log, key: string, km: number): number | null {
  if (log.activityType !== 'run') return null;
  const efforts = log.bestEfforts;
  if (!efforts || typeof efforts !== 'object') return null;
  const value = (efforts as Record<string, unknown>)[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value / km < MIN_PACE_SEC_PER_KM ? null : value;
}

export function ladder(logs: readonly Log[], today: string): Rung[] {
  const oldest = shiftDateStr(today, -(BEST_EFFORT_DAYS - 1));
  const month = today.slice(0, 7);
  return RUNGS.map(({ key, label, km }) => {
    const found = logs
      .flatMap((log) => {
        const date = normalizeDateParamIso(log.date);
        const timeSec = effortOf(log, key, km);
        if (!date || date > today || date < oldest || timeSec === null) return [];
        const runKm = typeof log.distanceKm === 'number' && Number.isFinite(log.distanceKm) && log.distanceKm > 0 ? log.distanceKm : null;
        return [{ date, timeSec, runKm }];
      })
      .sort((a, b) => a.date.localeCompare(b.date));
    const steps: Step[] = [];
    let fastest = Infinity;
    for (const effort of found) {
      if (effort.timeSec < fastest) {
        fastest = effort.timeSec;
        steps.push({ ...effort, text: stepText(effort) });
      }
    }
    const best = steps.length > 0 ? steps[steps.length - 1] : null;
    // "New" needs an earlier effort to have beaten, so a first effort in the window is not announced as a record.
    const newThisMonth = !!best && best.date.startsWith(month) && found.some((effort) => effort.date < `${month}-01`);
    const count = `${plural(found.length, 'run', 'runs')} with a ${label} effort in the last ${BEST_EFFORT_DAYS} days`;
    const lines = best
      ? [
          `Best: ${best.text}`,
          ...(newThisMonth ? ['New best this month'] : []),
          ...(steps.length > 1 ? [`Bests set, newest first:`, ...[...steps].reverse().map((step) => step.text)] : []),
        ]
      : [`No ${label} effort recorded in the last ${BEST_EFFORT_DAYS} days`];
    const spoken = `${label} best effort, ${count}. ${best ? `Best ${best.text}.` : 'None recorded.'}${newThisMonth ? ' New best this month.' : ''}${
      steps.length > 1 ? ` ${plural(steps.length, 'best', 'bests')} set over the period.` : ''
    }`;
    return { key, label, efforts: found.length, best, newThisMonth, steps, spoken, lines, count };
  });
}

export const NO_EFFORT_MESSAGE = `No run in the last ${BEST_EFFORT_DAYS} days has a recorded 1 km or 5 km effort. They come from a run saved with its route, so a treadmill run has none.`;

export const BEST_EFFORT_NOTE =
  'The fastest stretch of that length inside each run, as the run was saved. Only 1 km and 5 km are recorded, so there is no mile or 10 km here. A predicted time is worked out from one run; a done time is what you ran.';
