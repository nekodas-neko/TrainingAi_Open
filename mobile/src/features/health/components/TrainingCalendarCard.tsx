import { useState } from 'react';
import { shortSessionName } from '@trainingai/shared/session-palette';
import { Card, Legend, MonthCalendar } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { calendarSpec } from '../../workouts/data/models';
import { useLocalOnlyWorkouts } from '../../workouts/data/useWorkoutView';
import { ResourceStatus } from '../../workouts/components/ResourceStatus';
import { useSessionColors } from '../../workouts/useSessionColors';
import { useActivities } from '../../activities/data/ActivityProvider';
import { useHealthClock } from '../data/HealthDataProvider';
import { calendarMarks } from '../data/training-view';

// The training calendar: a dot per session in the session's colour (two dots on a two-session day),
// a cyan dot for a logged activity, and a legend that names them.
export function TrainingCalendarCard({ openDay }: { openDay: (date: string) => void }) {
  const { today, timezone } = useHealthClock();
  const { theme } = useTheme();
  const { sessions, color } = useSessionColors();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<string | null>(null);
  const [year, number] = month.split('-').map(Number);
  const state = useWorkoutResource(calendarSpec(year, number));
  const localOnly = useLocalOnlyWorkouts();
  const activities = useActivities();
  const activityColor = theme.training.activity;
  const { markers, dots } = calendarMarks({
    month,
    // #4610: completed workouts only. A view saved before `completedDays` shows what it has until
    // it reloads.
    trainedDays: state.data?.completedDays ?? state.data?.trainedDays ?? {},
    emptyOnlyDays: state.data?.completedDays ? state.data.emptyOnlyCompletedDays : state.data?.emptyOnlyDays,
    emptyColor: theme.colors.muted,
    activityDays: state.data?.activityDays ?? {},
    activities: activities.rows.map((row) => row.payload),
    // Only the phone's workouts the server doesn't list yet (#3880).
    workouts: localOnly,
    timezone,
    sessionColor: color,
    activityColor,
  });
  return (
    <Card>
      <MonthCalendar
        title="Training calendar"
        nativeStyle
        status={
          <ResourceStatus inline whenActive label="Calendar records" state={state} refresh={state.refresh} />
        }
        today={today}
        month={month}
        markers={markers}
        dots={dots}
        topAligned
        selected={selected ?? undefined}
        onMonthChange={setMonth}
        onSelect={(date) => {
          setSelected(date);
          openDay(date);
        }}
      />
      <Legend
        ruled
        centered
        items={[
          ...sessions.map((session) => ({
            label: shortSessionName(session.name),
            color: color(session.name),
          })),
          { label: 'Activity', color: activityColor },
        ]}
      />
    </Card>
  );
}
