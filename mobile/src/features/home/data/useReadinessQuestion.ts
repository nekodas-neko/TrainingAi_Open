import { useState } from 'react';
import { currentReadinessScore } from '@trainingai/shared/health/sleep-card-night';
import { CURRENT_VS_QUESTION } from '@trainingai/shared/types/day-checkin';
import { useHealthClock, useHealthSelector } from '../../health/data/HealthDataProvider';
import { readinessVerdictSpec } from '../../health/data/checkin';
import { readinessSpec } from '../../health/data/models';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { failureNotice } from '../../../core/reporting/index.ts';
import { isMarked } from '../../../core/sync/marked-answer.ts';
import { useHome } from './HomeProvider';
import {
  feelCheckin,
  readinessPrompt,
  readinessQuestionDismissKey,
  respondedToday,
  type Feel,
} from './readiness-prompt';

/**
 * The unusual-day readiness question's one reader (#3953): today's prompt, the local dismissal, and
 * the write path for an answer. The unusual-day card and the Exercise Readiness card both read the
 * prompt here, so the trigger and the wording live once.
 */
export function useReadinessQuestion() {
  // The store, the day and the three records it reads, not the whole health state (#4952).
  const { store, today } = useHealthClock();
  const operations = useHealthSelector((state) => state.operations);
  const checkins = useHealthSelector((state) => state.checkins);
  const readinessResponses = useHealthSelector((state) => state.readinessResponses);
  const home = useHome();
  const verdict = useWorkoutResource(readinessVerdictSpec(today));
  const readiness = useWorkoutResource(readinessSpec(today));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = operations.filter(
    (op) => op.domain === 'day_checkins' && op.date === today,
  );
  const row = pending.at(-1)?.payload ?? checkins[today] ?? null;
  const feelAnswered =
    row?.vsNormal != null && (row.vsNormalTouched as boolean | null | undefined) === true;
  // A queued answer is only in `readinessResponses` until its POST lands, so offline or in flight it
  // is the record that the question was dealt with today.
  const prompt = readinessPrompt(
    verdict.data?.verdict,
    feelAnswered || respondedToday(readinessResponses, today),
    // #4580: a marked answer's score can read lower than the truth; the question is then put on the
    // verdict's own score instead, so a lost read does not ask the person about a number that is wrong.
    isMarked(readiness.data) ? null : currentReadinessScore(readiness.data, today),
  );
  const dismissedToday = !!home.markers[readinessQuestionDismissKey(today)];
  async function answer(feel: Feel) {
    if (!store || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await store.saveCheckin(
        today,
        feelCheckin(row, feel, CURRENT_VS_QUESTION) as Parameters<
          typeof store.saveCheckin
        >[1],
      );
      await store.respondToReadiness(today, 'rated');
      verdict.refresh();
    } catch (failure) {
      setError(failureNotice('Could not save your answer on this phone. Try again.', failure));
    } finally {
      setBusy(false);
    }
  }
  /** "Not now": this phone only, for today. Not an answer, so nothing is queued for the server. */
  async function dismiss() {
    if (!home.store || busy) {
      return;
    }
    setError(null);
    try {
      await home.store.mark(readinessQuestionDismissKey(today));
    } catch (failure) {
      setError(failureNotice('Could not save that on this phone. Try again.', failure));
    }
  }
  return { prompt, dismissedToday, busy, error, answer, dismiss };
}
