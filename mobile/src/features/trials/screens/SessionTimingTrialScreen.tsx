import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import {
  AppText,
  Card,
  ChipPicker,
  Grid,
  MetricTile,
  PageLayout,
  Skeleton,
  Stack,
  StatusIndicator,
  TabPanel,
  TimeField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { SESSION_LENGTH_NOTE, lengthRow, minutesOverBudget, sessionLength } from '../data/session-length';
import { SESSIONS, hasSessions, liftLines, sessionTimeSpec, sessionTimeView, type Figure } from '../data/session-time';
import { liftingReadSpec } from '../data/shared-reads';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { formatSessionLength } from '@trainingai/shared/format/units';

const tabular = { fontVariant: ['tabular-nums' as const] };
/** Under load, resting and between lifts first; then the whole and what is left. */
const PART_ORDER: Figure['key'][] = ['loadMin', 'restMin', 'betweenMin', 'otherMin', 'totalMin'];

/**
 * Trial: for one program session, its usual length beside its budget and the finish time for a start time you
 * pick; then where the time of your last lifting sessions went. Read-only: it changes no budget. Its two reads
 * fail apart, so one never blanks the other.
 */
export function SessionTimingTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone, catalog } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('session-timing', today);
  const lengths = useTrialResource(liftingReadSpec, gate);
  const timing = useTrialResource(sessionTimeSpec, gate);
  const [start, setStart] = useState('18:00');
  const [picked, setPicked] = useState<string | null>(null);
  const nextId = catalog?.recommendation.sessionId ?? null;
  const sessions = catalog?.program ? [...catalog.program.sessions].sort((a, b) => Number(b.id === nextId) - Number(a.id === nextId)) : [];
  const session = sessions.find((s) => s.id === picked) ?? sessions[0] ?? null;
  const length = session && lengths.data ? sessionLength(lengths.data.sessions, session.id, session.budgetMinutes) : null;
  const row = session && lengths.data ? lengthRow(session, lengths.data.sessions, start, today, timezone) : null;
  const over = length ? minutesOverBudget(length) : null;
  const view = timing.data && hasSessions(timing.data) ? sessionTimeView(timing.data) : null;
  const refresh = () => {
    lengths.refresh();
    timing.refresh();
  };
  const waiting = (
    <Card>
      <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
    </Card>
  );
  return (
    <PageLayout
      title="Session time"
      subtitle="Trial · one program session at a time"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Session time"
            busy={lengths.loading || timing.loading}
            error={(lengths.data ? lengths.error : null) ?? (timing.data ? timing.error : null)}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={lengths.refreshing || timing.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : gate !== 'on' && !lengths.data && !timing.data ? (
            waiting
          ) : (
            <>
              {catalog && sessions.length === 0 ? (
                <AppText tone="muted">No program yet. Once your program has sessions, how long each one runs shows here.</AppText>
              ) : !lengths.data && lengths.error ? (
                <ReadFailedCard failure={lengths.error} title="Couldn’t load your session lengths" actionLabel="Retry session lengths" loading={lengths.refreshing} onRetry={lengths.refresh} />
              ) : !session || !length || !row ? (
                waiting
              ) : (
                <>
                  <ChipPicker
                    label="Session"
                    value={session.id}
                    options={sessions.map((s) => ({ label: s.id === nextId ? `${s.name} · next` : s.name, value: s.id }))}
                    onChange={(value) => value && setPicked(value)}
                  />
                  <Grid columns={3} gap="sm">
                    <MetricTile compact label="Usual" value={length.medianMin === null ? null : formatSessionLength(length.medianMin)} caption="median" />
                    <MetricTile compact label="Budget" value={length.budgetMin === null ? null : formatSessionLength(length.budgetMin)} caption="your program" />
                    <MetricTile compact label="Over" value={over === null ? null : formatSessionLength(over)} caption={over === 0 ? 'within budget' : 'usual less budget'} />
                  </Grid>
                  <Card>
                    <Stack gap="xs" accessible accessibilityLabel={row.label}>
                      <AppText variant="heading">{row.name}</AppText>
                      <AppText style={tabular}>{row.took}</AppText>
                      <AppText style={tabular}>{row.budget}</AppText>
                      {row.note ? <AppText variant="caption" tone="muted">{row.note}</AppText> : null}
                    </Stack>
                    <TimeField label="Start time" value={start} onChange={setStart} timezone={timezone} />
                    {row.finish ? <AppText style={tabular}>{row.finish}</AppText> : null}
                  </Card>
                </>
              )}
              {!timing.data ? (
                timing.error ? (
                  <ReadFailedCard failure={timing.error} title="Couldn’t load where the time went" actionLabel="Retry session time" loading={timing.refreshing} onRetry={timing.refresh} />
                ) : (
                  waiting
                )
              ) : !view ? (
                <AppText tone="muted">No finished lifting session yet. Finish one and where its time went shows here.</AppText>
              ) : (
                <>
                  <Card accessible accessibilityLabel={view.label}>
                    <AppText variant="heading">Where it goes</AppText>
                    <AppText variant="caption" tone="muted">
                      {`Median of your last ${view.sessions} ${view.sessions === 1 ? 'session' : 'sessions'}, every program session together (up to ${SESSIONS})`}
                    </AppText>
                    <Stack gap="xs">
                      {PART_ORDER.map((key) => view.figures.find((f) => f.key === key)!).map((f) => (
                        <Stack key={f.key} direction="row" justify="space-between">
                          <AppText variant="label">{f.label}</AppText>
                          <AppText style={{ ...tabular, flexShrink: 1, textAlign: 'right' }}>{f.text}</AppText>
                        </Stack>
                      ))}
                    </Stack>
                    {view.summary ? <AppText variant="caption" tone="muted">{view.summary}</AppText> : null}
                  </Card>
                  {timing.data.lifts.length > 0 ? (
                    <Card>
                      <AppText variant="heading">Rest by lift</AppText>
                      <AppText variant="caption" tone="muted">Median rest you took beside the rest your plan set</AppText>
                      <Stack gap="sm">
                        {liftLines(timing.data.lifts).map((line) => (
                          <Stack key={line.key} gap="xs" accessible accessibilityLabel={line.label}>
                            <AppText variant="label">{line.name}</AppText>
                            <AppText variant="caption" style={tabular}>{line.text}</AppText>
                          </Stack>
                        ))}
                      </Stack>
                    </Card>
                  ) : null}
                  {view.leftOut ? <AppText tone="muted">{view.leftOut}</AppText> : null}
                  <AppText variant="caption" tone="muted">
                    Each session’s time is its length less any pause. The medians are taken one at a time, so they do not add up to the total. A median needs at least 5 sessions, or 5 rests for a lift, before it is shown. The planned rest is the one saved with each set. This shows where the time went, not what it should be. Nothing in the app reads it.
                  </AppText>
                </>
              )}
              <AppText variant="caption" tone="muted">{SESSION_LENGTH_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
