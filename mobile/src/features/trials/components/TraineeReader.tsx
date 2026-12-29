import { useEffect } from 'react';
import { sentProgramsSpec, type SentProgram } from '../data/programs-sent';
import type { TrialGate } from '../data/trial-state';
import { useTrialResource } from '../data/useTrialResource';
import type { TraineeRead } from '../data/training-others';

export type TraineeAnswer = { read: TraineeRead; programs: readonly SentProgram[] | null; refreshing: boolean; failure?: string | null };
export type TraineeReport = (traineeId: string, answer: TraineeAnswer | null, refresh: (() => void) | null) => void;

/**
 * The programs sent to one person you train, read once for the whole screen (their row and what opens under it). It
 * paints nothing; the answer is held in memory only and dropped on leaving.
 */
export function TraineeReader({ traineeId, gate, report }: { traineeId: string; gate: TrialGate; report: TraineeReport }) {
  const read = useTrialResource(sentProgramsSpec(traineeId), gate, { dropOnLeave: true });
  const { refresh } = read;
  const failed = read.error !== null || read.notFound;
  const programs = failed ? null : (read.data?.programs ?? null);
  const state: TraineeRead = failed ? 'failed' : programs ? 'read' : 'reading';
  const refreshing = read.refreshing;
  useEffect(() => {
    report(traineeId, { read: state, programs, refreshing, failure: read.error }, refresh);
  }, [traineeId, state, programs, refreshing, read.error, refresh, report]);
  useEffect(() => () => report(traineeId, null, null), [traineeId, report]);
  return null;
}
