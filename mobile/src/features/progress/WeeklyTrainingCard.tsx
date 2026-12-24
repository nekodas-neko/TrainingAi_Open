import { formatCount } from '@trainingai/shared/format/number';
import type { z } from 'zod';
import type { ReactNode } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { shortSessionName } from '@trainingai/shared/session-palette';
import { AppText, BarChart, Card, Legend, Stack } from '../../shared/ui';
import { useTheme } from '../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../workouts/WorkoutProvider';
import { useSessionColors } from '../workouts/useSessionColors';
import { weeklySpec } from '../workouts/data/models';
import { formatSessionLength, spokenDurations } from '@trainingai/shared/format/units';

export function WeeklyTrainingCard({
  data,
  header,
  readable = false,
}: {
  data: z.infer<typeof weeklySpec.schema>;
  /** The card's title row: the Health panel's own header, so every card title reads alike. */
  header: ReactNode;
  // Larger bar labels and a value axis (Health Training).
  readable?: boolean;
}) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const { sessions, color } = useSessionColors();
  const today = todayInTz(timezone).replace(/-/g, '/');
  const stats = [
    { label: 'Sessions', value: formatCount(data.totalSessions), unit: 'this week' },
    { label: 'Sets', value: formatCount(data.totalSets), unit: 'logged' },
    {
      label: 'Volume',
      value: data.totalVolumeKg > 0 ? formatCount(data.totalVolumeKg) : '—',
      unit: 'kg lifted',
    },
    {
      label: 'Avg duration',
      value: data.avgDurationMin === null ? '—' : formatSessionLength(data.avgDurationMin),
      unit: 'per session',
    },
  ];
  return (
    <Card>
      {header}
      <BarChart
        label="This week's volume"
        readable={readable}
        yAxis={readable}
        axisUnit={readable ? 'kg' : undefined}
        bars={data.days.map((day) => ({
          label: day.label,
          value: day.volume > 0 ? day.volume : day.deloadVolume,
          colors: day.sessions.map(color),
          reduced: day.volume === 0 && day.deloadVolume > 0,
          annotation: [day.isDeload ? 'D' : '', day.isTesting ? 'T' : ''].filter(Boolean).join('·'),
          selected: day.dateKey.replace(/-/g, '/') === today,
          // Ahead by the user's own date; the days and their order follow the user's week start.
          upcoming: day.dateKey.replace(/-/g, '/') > today && !day.volume && !day.deloadVolume,
        }))}
      />
      {!!sessions.length && (
        <Legend
          ruled
          tinted
          items={sessions.map((session) => ({
            label: shortSessionName(session.name),
            color: color(session.name),
          }))}
        />
      )}
      <Stack
        direction="row"
        gap="sm"
        style={{
          paddingTop: theme.spacing.md,
          borderTopWidth: 1,
          borderTopColor: theme.colors.border,
        }}
      >
        {stats.map((stat) => (
          <Stack key={stat.label} gap="xxs" align="center" style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="heading" tone="brand" accessibilityLabel={spokenDurations(stat.value)}>
              {stat.value}
            </AppText>
            <AppText variant="micro" tone="muted" style={{ textAlign: 'center' }}>
              {stat.label}
            </AppText>
            <AppText variant="caption" tone="muted" style={{ textAlign: 'center' }}>
              {stat.unit}
            </AppText>
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}
