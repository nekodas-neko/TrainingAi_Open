import { useEffect, useRef, useState } from 'react';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { todayInTz } from '@trainingai/shared/date-utils';
import {
  MAX_SLOWER_START_SEC,
  formatClockTime,
  formatUnits,
  planLines,
  readoutText,
  splitTable,
  unitLengthKm,
  unitWord,
  type PaceUnit,
} from '@trainingai/shared/running/pace-plan';
import { formatPaceValue } from '@trainingai/shared/health/vdot';
import { accountWipeCount } from '../../../core/account-caches.ts';
import { AppText, Card, NumericStepper, PageLayout, SegmentedControl, Skeleton, Stack, StatusIndicator, TabPanel, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import {
  GIVEN_LABEL,
  PLANNER_KEY,
  PLANNER_NOTE,
  emptyPlanner,
  plan,
  readPlanner,
  reference,
  savePlanner,
  type GivenKind,
  type PlannerState,
} from '../data/pace-planner';
import { raceRunsSpec } from '../data/race-trial';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';
import { InlineRetry } from '../components/InlineRetry';

const VALUE_HINT: Record<GivenKind, string> = { time: '52:00', pace: '5:12', speed: '11.5' };

/**
 * Trial: a calculator. A distance and a goal time, a pace or a speed give the other two, a split table for each
 * kilometre or mile, and a slower-start option; beside it, for reference, the pace of the last runs of about that
 * length and the zone paces. The last distance is kept on this phone; nothing else is saved or sent.
 */
export function PacePlannerTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('pace-planner', today);
  const runs = useTrialResource(raceRunsSpec, gate);
  const stored = useTrialStored<PlannerState>(PLANNER_KEY, readPlanner, savePlanner, emptyPlanner);
  const [unit, setUnit] = useState<PaceUnit>('km');
  const [kind, setKind] = useState<GivenKind>('time');
  const [distance, setDistance] = useState('');
  const [value, setValue] = useState('');
  const [slower, setSlower] = useState('0');
  const seeded = useRef(false);
  // The kept distance fills the field once, when it is read and nothing has been typed.
  useEffect(() => {
    if (seeded.current || !stored.loaded) return;
    seeded.current = true;
    if (stored.value.distanceKm !== null && distance === '') setDistance(String(Math.round((stored.value.distanceKm / unitLengthKm(unit)) * 100) / 100));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on the first read
  }, [stored.loaded]);
  const result = plan(distance, kind, value, unit);
  const figures = result && 'figures' in result ? result.figures : null;
  const slowerSec = Math.min(MAX_SLOWER_START_SEC, Math.max(0, Math.round(Number(slower) || 0)));
  const lines = figures ? planLines({ distanceKm: figures.distanceKm, paceSecPerKm: figures.paceSecPerKm, unit, slowerStartSec: slowerSec }) : null;
  const splits = figures ? splitTable({ distanceKm: figures.distanceKm, paceSecPerKm: figures.paceSecPerKm, unit, slowerStartSec: slowerSec }) : null;
  const ref = figures && runs.data ? reference(runs.data.activityLogs, figures.distanceKm, today) : null;
  // The last distance is kept once the person stops typing for a moment, and only when it is a usable one.
  const keptKm = stored.value.distanceKm;
  const change = stored.change;
  // The wipe count when the fields last changed (#4964). Noted apart from the timer below, which restarts on any redraw.
  const typedAt = useRef(0);
  useEffect(() => {
    typedAt.current = accountWipeCount();
  }, [distance, kind, value, unit]);
  useEffect(() => {
    if (!figures || !stored.loaded || Math.abs((keptKm ?? -1) - figures.distanceKm) < 1e-9) return;
    const timer = setTimeout(() => {
      if (accountWipeCount() === typedAt.current) change({ distanceKm: figures.distanceKm });
    }, 600);
    return () => clearTimeout(timer);
  }, [figures, keptKm, stored.loaded, change]);
  const shown = trialView({ gate, hasData: stored.loaded, loading: !stored.loaded, empty: false });
  const word = unitWord(unit);
  return (
    <PageLayout
      title="Run pace planner"
      subtitle="Trial · calculator"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Run pace planner" busy={runs.loading} error={runs.data ? runs.error : null} onRetry={runs.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={runs.refreshing} onRefresh={gate === 'on' ? runs.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : (
            <>
              <Card>
                <SegmentedControl
                  label="Distance unit"
                  options={[
                    { label: 'Kilometres', value: 'km' },
                    { label: 'Miles', value: 'mi' },
                  ]}
                  value={unit}
                  onChange={setUnit}
                />
                <TextField
                  label={`Distance (${unit === 'mi' ? 'miles' : 'km'})`}
                  value={distance}
                  onChangeText={setDistance}
                  keyboardType="decimal-pad"
                  placeholder={unit === 'mi' ? '6.2' : '10'}
                />
                <SegmentedControl
                  label="I know my"
                  options={(['time', 'pace', 'speed'] as const).map((k) => ({ label: GIVEN_LABEL[k], value: k }))}
                  value={kind}
                  onChange={(next) => {
                    setKind(next);
                    setValue('');
                  }}
                />
                <TextField
                  label={kind === 'speed' ? 'Speed (km/h)' : kind === 'pace' ? `Pace (per ${word})` : 'Goal time'}
                  value={value}
                  onChangeText={setValue}
                  keyboardType={kind === 'speed' ? 'decimal-pad' : 'numbers-and-punctuation'}
                  placeholder={VALUE_HINT[kind]}
                />
                {result && 'error' in result ? <AppText variant="caption" tone="danger" accessibilityRole="alert">{result.error}</AppText> : null}
              </Card>
              {figures && lines ? (
                <>
                  <Card accessible accessibilityLabel={`${readoutText(figures)} ${lines.even}${lines.slower ? ` ${lines.slower}` : ''}`}>
                    <Stack gap="xs">
                      <AppText variant="heading">Plan</AppText>
                      <AppText style={{ fontVariant: ['tabular-nums'] }}>{readoutText(figures)}</AppText>
                      <AppText style={{ fontVariant: ['tabular-nums'] }}>{lines.even}</AppText>
                      {lines.slower ? <AppText style={{ fontVariant: ['tabular-nums'] }}>{lines.slower}</AppText> : null}
                    </Stack>
                  </Card>
                  <Card>
                    <NumericStepper
                      label={`Start slower (seconds per ${word})`}
                      value={slower}
                      onChange={setSlower}
                      min={0}
                      max={MAX_SLOWER_START_SEC}
                      unit="s"
                      inline
                    />
                    <AppText variant="caption" tone="muted">
                      The first half is that much slower and the second half that much faster, so the total time stays the same.
                    </AppText>
                  </Card>
                  {splits ? (
                    <Card>
                      <AppText variant="heading">Splits</AppText>
                      {splits.map((split) => {
                        const name = `${unit === 'mi' ? 'Mile' : 'Km'} ${split.index}${split.units < 0.995 ? ` (${formatUnits(split.units)})` : ''}`;
                        const pace = formatClockTime(split.timeSec);
                        const total = formatClockTime(split.cumulativeSec);
                        const per = formatPaceValue(split.paceSecPerKm * unitLengthKm(unit));
                        return (
                          <Stack
                            key={split.index}
                            direction="row"
                            justify="space-between"
                            accessible
                            accessibilityLabel={`${name}: ${pace}, pace ${per} per ${word}, total ${total}`}
                          >
                            <AppText>{name}</AppText>
                            <AppText style={{ fontVariant: ['tabular-nums'] }}>{`${pace} · ${total}`}</AppText>
                          </Stack>
                        );
                      })}
                      <AppText variant="caption" tone="muted">Each row: the split, then the time so far.</AppText>
                    </Card>
                  ) : null}
                  {ref ? (
                    <Card accessible accessibilityLabel={`For reference. ${ref.label}`}>
                      <Stack gap="xs">
                        <AppText variant="heading">For reference</AppText>
                        <AppText>{ref.runsText}</AppText>
                        <AppText>{ref.zonesText}</AppText>
                      </Stack>
                    </Card>
                  ) : runs.error && !runs.data ? (
                    <InlineRetry failure={runs.error} message="Your recent runs could not be read, so there is no reference beside the plan." onRetry={runs.refresh} what="your recent runs" />
                  ) : null}
                </>
              ) : null}
              {stored.saveFailed ? <SaveFailedNote /> : null}
              <AppText variant="caption" tone="muted">{PLANNER_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
