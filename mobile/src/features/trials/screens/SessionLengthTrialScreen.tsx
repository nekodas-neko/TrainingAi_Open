import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel, TimeField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { SESSION_LENGTH_NOTE, lengthRow } from '../data/session-length';
import { liftingReadSpec } from '../data/shared-reads';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: how long each program session has taken (median and range of the last 8 finished workouts of that
 * session, matched by its id), the time budget the plan holds beside it, and the finish time for a start time you
 * pick. The next session comes first. Read-only: it changes no budget and says nothing about over or under.
 */
export function SessionLengthTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone, catalog } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('session-length', today);
  const read = useTrialResource(liftingReadSpec, gate);
  const [start, setStart] = useState('18:00');
  const program = catalog?.program ?? null;
  const nextId = catalog?.recommendation.sessionId ?? null;
  const sessions = program ? [...program.sessions].sort((a, b) => Number(b.id === nextId) - Number(a.id === nextId)) : [];
  const shown = trialView({ gate, hasData: !!read.data, loading: read.loading, empty: !!read.data && sessions.length === 0 });
  return (
    <PageLayout
      title="How long each session runs"
      subtitle="Trial · last 8 finished sessions"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="How long each session runs" busy={read.loading} error={read.data ? read.error : null} onRetry={read.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={read.refreshing} onRefresh={gate === 'on' ? read.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !read.data ? (
            <StateCard
              error
              title="Couldn’t load your sessions"
              message="Check your connection and try again."
              action="Retry"
              loading={read.refreshing}
              onAction={read.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No program yet" message="Once your program has sessions, how long each one runs shows here." />
          ) : (
            <>
              <Card>
                <TimeField label="Start time" value={start} onChange={setStart} timezone={timezone} />
              </Card>
              {sessions.map((session) => {
                const row = lengthRow(session, read.data!.sessions, start, today, timezone);
                const next = session.id === nextId;
                return (
                  <Card key={row.key} accessible accessibilityLabel={`${next ? 'Next session. ' : ''}${row.label}`}>
                    <Stack gap="xs">
                      <AppText variant="heading">{row.name}</AppText>
                      {next ? <AppText variant="caption" tone="muted">Next session</AppText> : null}
                      <AppText style={{ fontVariant: ['tabular-nums'] }}>{row.took}</AppText>
                      <AppText style={{ fontVariant: ['tabular-nums'] }}>{row.budget}</AppText>
                      {row.finish ? <AppText style={{ fontVariant: ['tabular-nums'] }}>{row.finish}</AppText> : null}
                      {row.note ? <AppText variant="caption" tone="muted">{row.note}</AppText> : null}
                    </Stack>
                  </Card>
                );
              })}
              <AppText variant="caption" tone="muted">{SESSION_LENGTH_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
