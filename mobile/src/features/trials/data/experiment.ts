import { readStored, removeWithCopies } from './damaged';
import { z } from 'zod';
import { registerAccountCache } from '../../../core/account-caches.ts';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { EXPERIMENT_DAYS, experimentResult } from '@trainingai/shared/health/behaviour-insights';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import {
  behaviourByKey,
  comparisonLines,
  isBehaviourKey,
  isMetricKey,
  metricByKey,
  morningReadings,
  type BehaviourKey,
  type MetricKey,
} from './behaviour-trial.ts';

/** The one running experiment, kept on this phone for the account. Nothing here is sent to the server. */
export const EXPERIMENT_KEY = 'trials.experiment.v1';

export type Experiment = { behaviour: BehaviourKey; metric: MetricKey; start: string };

const schema = z.object({
  behaviour: z.string().refine(isBehaviourKey),
  metric: z.string().refine(isMetricKey),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/** Anything unreadable is no experiment: a damaged entry never starts one. */
export function parseExperiment(raw: string | null): Experiment | null {
  if (!raw) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? (parsed.data as Experiment) : null;
  } catch {
    return null;
  }
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readExperiment(storage: ScopedStorage): Promise<Experiment | null> {
  return readStored(storage, EXPERIMENT_KEY, parseExperiment, undefined, (v) => JSON.stringify(v));
}

/** Starting again replaces the one that was there: there is only ever one. */
export async function startExperiment(storage: ScopedStorage, experiment: Experiment) {
  await storage.set(EXPERIMENT_KEY, JSON.stringify(experiment));
  return experiment;
}

export async function endExperiment(storage: ScopedStorage) {
  await removeWithCopies(storage, EXPERIMENT_KEY);
  return null;
}

// What was last read or saved for each account in this run, so a repeat visit paints at once.
const held = new Map<string, Experiment | null>();
export const heldExperiment = (accountKey: string | null): Experiment | null | undefined =>
  accountKey ? held.get(accountKey) : undefined;
export const holdExperiment = (accountKey: string | null, value: Experiment | null) => {
  if (accountKey) held.set(accountKey, value);
};
export const clearHeldExperiments = registerAccountCache(() => held.clear());

export type ExperimentAction = 'end' | 'clear' | 'restart';

/** What each button asks before it acts: end and clear cannot be undone, restart drops the days so far. */
export function experimentConfirm(action: ExperimentAction) {
  switch (action) {
    case 'end':
      return {
        title: 'End this experiment?',
        message: `It stops now and the days so far are not compared. You can start another any time.`,
        confirm: 'End this experiment',
      };
    case 'clear':
      return {
        title: 'Clear this result?',
        message: 'The result is removed from this phone. You can start another experiment after.',
        confirm: 'Clear result',
      };
    case 'restart':
    default:
      return {
        title: 'Restart from today?',
        message: `The ${EXPERIMENT_DAYS} days start again from today, and the days so far are dropped.`,
        confirm: 'Restart from today',
      };
  }
}

type Row = { date: string; [field: string]: unknown };

/**
 * What the screen shows for the experiment on `today`, from the year of body rows. `hasDays` is whether the
 * days read answered: an experiment whose behaviour or reading comes from it cannot be judged without it.
 */
export function experimentView(experiment: Experiment, rows: readonly Row[] | null, today: string, hasDays = true) {
  const behaviour = behaviourByKey(experiment.behaviour)!;
  const metric = metricByKey(experiment.metric)!;
  const started = formatDateDisplay(experiment.start, 'short');
  const title = `${behaviour.plan} · ${metric.label.toLowerCase()}`;
  const mornings = morningReadings(rows ?? [], experiment.metric);
  const result = experimentResult(experiment.start, today, mornings);
  if (result.state === 'running') {
    return {
      state: 'running' as const,
      title,
      started,
      day: result.day,
      progress: `Day ${Math.min(result.day, EXPERIMENT_DAYS)} of ${EXPERIMENT_DAYS}`,
    };
  }
  const shown = comparisonLines(result.comparison, metric.unit, { with: 'During', without: 'Before' });
  return {
    state: 'finished' as const,
    title,
    started,
    // No rows, or a days-read behaviour or reading with no days data, is "could not read", never "not enough days".
    needsRows: rows === null || (!hasDays && (behaviour.from === 'days' || metric.from === 'days')),
    periods: `Before: ${formatDateDisplay(result.before.from, 'short')} to ${formatDateDisplay(result.before.to, 'short')}. During: ${formatDateDisplay(result.during.from, 'short')} to ${formatDateDisplay(result.during.to, 'short')}.`,
    ...shown,
  };
}
