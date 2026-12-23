import { useEffect, useRef } from 'react';
import { todayInTz, weekStartForDay, shiftDateStr } from '@trainingai/shared/date-utils';
import { usePlatformIntegrations } from '../PlatformProvider';
import { useWorkoutJournal } from '../../workouts/logging/WorkoutJournalProvider';
import { useActivities } from '../../activities/data/ActivityProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { HEALTH_ALERT_TARGET } from '../data/models';
import { reviewDateOf } from '../data/daily-reminders.ts';
import type { HealthDetail } from '../../health/screens/HealthDetailScreen';
import type { Tab } from '../../../app/navigation/tabs';
import { estimateActionFrom, type EstimateAction } from '../../meal-plans/data/estimated-meals';
import { deviceTimezone } from '../../../shared/device-timezone.ts';
export function AlertNavigation({
  onWorkout,
  onWalk,
  onTab,
  onHealthDetail,
  onReview,
  onWeek,
  onMealEstimate,
}: {
  onWorkout: (id: string) => void;
  onWalk: () => void;
  onTab: (tab: Tab) => void;
  /** A health alert's tap: the Health tab with this view open (#3541). */
  onHealthDetail: (detail: HealthDetail) => void;
  /** The day the reminder was about; undefined is today. */
  onReview: (date?: string) => void;
  onWeek: (week: string) => void;
  /** A meal reminder's action, or a tap on it, for one plan meal (#2123). */
  onMealEstimate: (request: {
    id: string;
    planMealId: string;
    date: string;
    action: EstimateAction;
  }) => void;
}) {
  const { opened, state } = usePlatformIntegrations();
  const journal = useWorkoutJournal(),
    activity = useActivities(),
    account = useAccountContext();
  const handled = useRef<unknown>(null);
  useEffect(() => {
    if (
      !opened ||
      !state?.ready ||
      opened.scope !== state.settings.scope ||
      handled.current === opened.responseId
    )
      return;
    if (
      (opened.target === 'workout' && opened.recordId && !journal.ready) ||
      (opened.target === 'walk' && !activity.ready)
    )
      return;
    handled.current = opened.responseId;
    if (opened.target === 'workout') {
      const record = journal.data.workouts.find((row) => row.id === opened.recordId);
      if (record) onWorkout(record.id);
      else onTab('Workout');
    } else if (opened.target === 'walk') {
      if (activity.session?.id === opened.recordId) onWalk();
      else onTab('Workout');
    } else if (opened.target === 'nutrition') {
      const meal = opened.mealEstimate as { planMealId?: unknown; date?: unknown } | null;
      if (typeof meal?.planMealId === 'string' && typeof meal.date === 'string') {
        onMealEstimate({
          id: String(opened.responseId),
          planMealId: meal.planMealId,
          date: meal.date,
          action: estimateActionFrom(opened.actionIdentifier),
        });
      }
      onTab('Nutrition');
    }
    else if (opened.target === 'review') onReview(reviewDateOf(opened));
    else if (opened.target === 'week') {
      const today = todayInTz(
        account.dataReader?.timezone ?? deviceTimezone(),
      );
      onWeek(shiftDateStr(weekStartForDay(today), -7));
    } else if (opened.target === 'health') onTab('Health');
    else if (opened.target === HEALTH_ALERT_TARGET) onHealthDetail('readiness');
  }, [
    opened,
    state,
    journal.ready,
    journal.data.workouts,
    activity.ready,
    activity.session,
    account.dataReader,
    onWorkout,
    onWalk,
    onTab,
    onHealthDetail,
    onReview,
    onWeek,
    onMealEstimate,
  ]);
  return null;
}
