import { useState } from 'react';
import { formatDateDisplay, formatTimeOfDay, normalizeDateParamIso, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, Grid, ListRow, MetricTile, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel, TimeField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { SleepStripRow, SleepTrack } from '../components/SleepStripRow';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
import {
  BEDTIME_KEY,
  BEDTIME_NIGHTS,
  BEDTIME_NOTE,
  bedtimePlan,
  emptyBedtime,
  notEnoughText,
  readBedtime,
  saveBedtime,
  sleepMedians,
  wakeTimeExists,
  WAKE_SKIPPED_TEXT,
  type BedtimeState,
} from '../data/bedtime-plan';
import { REGULARITY_NIGHTS, bedLine, nightLabel, regularity, regularityNights, spreadTile, wakeLine, REGULARITY_MIN_NIGHTS } from '../data/sleep-regularity';
import { AXIS_MARKS, STRIP_NIGHTS, STRIP_NOTE, fewLine, leftOutLines, stripState, stripView } from '../data/sleep-strip';
import { notEnough } from '../data/not-enough';
import { spokenCard, spokenRow } from '../data/spoken';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

const SHORT_STRIP_NIGHTS = 7;
const tabular = { fontVariant: ['tabular-nums' as const] };

/**
 * Trial: tomorrow's bedtime counted back from a wake time you type, the last 7 nights (or 4 weeks) on one clock, how
 * much your bed and wake times vary, and the nights behind it. All of it comes from the one read of the last 30 nights.
 * A comparison only: no score, no target, and nothing else reads it.
 */
export function BedAndWakeTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('bed-and-wake', today);
  const sleep = useTrialResource(sleepSpec(today), gate);
  const stored = useTrialStored<BedtimeState>(BEDTIME_KEY, readBedtime, saveBedtime, emptyBedtime);
  const [working, setWorking] = useState(false);
  const [allWeeks, setAllWeeks] = useState(false);
  const rows = sleep.data ?? null;
  const shown = trialView({ gate, hasData: !!rows, loading: sleep.loading, empty: false });
  return (
    <PageLayout
      title="Bed and wake times"
      subtitle={`Trial · last ${BEDTIME_NIGHTS} nights`}
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Bed and wake times" busy={sleep.loading} error={rows ? sleep.error : null} onRetry={sleep.refresh} /> : undefined}
    >
      <TabPanel refreshing={sleep.refreshing} onRefresh={gate === 'on' ? sleep.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !rows ? (
            <ReadFailedCard title="Couldn’t load your sleep" loading={sleep.refreshing} onRetry={sleep.refresh} />
          ) : (
            body(rows)
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );

  function body(nights: NonNullable<typeof rows>) {
    const medians = sleepMedians(nights, today);
    const plan = bedtimePlan(stored.value.wake, medians, today, timezone);
    const skipped = !wakeTimeExists(stored.value.wake, today, timezone);
    const short = notEnoughText(medians);
    const value = !stored.loaded ? null : short ? null : plan ? plan.lightsOutText : skipped ? null : 'Set wake time';
    // An unread wake time is not a missing one (#4612).
    const answer = plan?.label ?? short ?? (!stored.loaded ? 'Reading your saved wake time…' : skipped ? WAKE_SKIPPED_TEXT : 'Type a wake time to see the bedtime.');

    const strip = stripView(nights, today, timezone);
    const from = shiftDateStr(today, -(SHORT_STRIP_NIGHTS - 1));
    const week = stripView(nights.filter((n) => (normalizeDateParamIso(n.date) ?? '') >= from), today, timezone);
    const state = stripState(strip);
    const drawn = allWeeks ? strip : week;

    const view = regularity(regularityNights(nights, today), timezone);
    const bedBasis = view.bedSpread === null ? `${notEnough('nights', view.bedNights, REGULARITY_MIN_NIGHTS)}.` : `Based on ${view.bedNights} nights.`;
    const wakeBasis = view.wakeSpread === null ? `${notEnough('nights', view.wakeNights, REGULARITY_MIN_NIGHTS)}.` : `Based on ${view.wakeNights} nights.`;
    const hours = medians.medianHours === null ? null : `${(Math.round(medians.medianHours * 10) / 10).toFixed(1)} h`;

    return (
      <>
        {stored.failed ? (
          <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
        ) : (
          <Card>
            <ListRow
              title="Bedtime for tomorrow"
              subtitle={short ?? (skipped ? WAKE_SKIPPED_TEXT : undefined)}
              accessibilityLabel={spokenRow('Bedtime for tomorrow', answer)}
              expanded={working}
              divider={false}
              density="compact"
              trailing={value ? <AppText variant="heading" style={{ ...tabular, flexShrink: 1, textAlign: 'right' }}>{value}</AppText> : undefined}
              onPress={() => setWorking(!working)}
            />
            {working ? (
              <Stack gap="sm">
                <TimeField
                  label={`Wake time on ${shiftDateStr(today, 1)}`}
                  value={stored.value.wake ?? ''}
                  onChange={(wake) => stored.change({ wake: wake || null })}
                  timezone={timezone}
                  optional
                />
                <Stack gap="xs" accessible accessibilityLabel={answer}>
                  <AppText variant="heading">Counted back from your wake time</AppText>
                  {short ? (
                    <AppText style={tabular}>{short}</AppText>
                  ) : plan ? (
                    <>
                      <AppText style={tabular}>{plan.line}</AppText>
                      <AppText variant="caption" tone="muted">Median of your last {medians.nights} nights.</AppText>
                    </>
                  ) : skipped ? (
                    <AppText style={tabular}>{WAKE_SKIPPED_TEXT}</AppText>
                  ) : (
                    <AppText tone="muted">{stored.loaded ? 'Type a wake time to see it counted back.' : 'Reading your saved wake time…'}</AppText>
                  )}
                </Stack>
                <AppText variant="caption" tone="muted">{BEDTIME_NOTE}</AppText>
              </Stack>
            ) : null}
          </Card>
        )}
        {stored.saveFailed ? <SaveFailedNote /> : null}

        {state === 'empty' ? (
          <AppText tone="muted">{`No nights in the last ${STRIP_NIGHTS} days. Once your sleep has been recorded for a few nights, they are drawn here.`}</AppText>
        ) : (
          <Card>
            <AppText variant="heading">{allWeeks ? 'Last 4 weeks' : `Last ${SHORT_STRIP_NIGHTS} nights`}</AppText>
            {state === 'few' ? (
              <AppText tone="muted">{fewLine(strip)}</AppText>
            ) : (
              <>
                {allWeeks ? <AppText variant="caption" tone="muted">{`${strip.bars.length} nights, newest first. Tap a night to hear it.`}</AppText> : null}
                {drawn.bars.length === 0 ? <AppText tone="muted">{`No night to draw in the last ${SHORT_STRIP_NIGHTS}.`}</AppText> : null}
                <Stack gap="sm">
                  {drawn.bars.map((bar) =>
                    allWeeks ? (
                      <SleepStripRow key={`all:${bar.date}`} bar={bar} />
                    ) : (
                      <Stack key={`week:${bar.date}`} direction="row" align="center" gap="sm" accessible accessibilityLabel={bar.label}>
                        <AppText variant="caption" tone="muted" style={{ minWidth: theme.sizes.touchTarget }}>
                          {formatDateDisplay(bar.date, 'weekday-date').split(/[ ,]/)[0]}
                        </AppText>
                        <Stack style={{ flex: 1 }}>
                          <SleepTrack bar={bar} />
                        </Stack>
                      </Stack>
                    ),
                  )}
                </Stack>
                <Stack direction="row" justify="space-between" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                  {AXIS_MARKS.map((mark) => (
                    <AppText key={mark.text} variant="caption" tone="muted">{mark.text}</AppText>
                  ))}
                </Stack>
              </>
            )}
            {leftOutLines(drawn).map((line) => (
              <AppText key={line} variant="caption" tone="muted">{line}</AppText>
            ))}
            <AppText variant="caption" tone="muted">{STRIP_NOTE}</AppText>
            <AppButton
              title={allWeeks ? `Show ${SHORT_STRIP_NIGHTS} nights` : 'Show all 4 weeks'}
              variant="surface"
              accessibilityState={{ expanded: allWeeks }}
              onPress={() => setAllWeeks(!allWeeks)}
            />
          </Card>
        )}

        <Grid columns={3} gap="sm">
          <MetricTile compact label="Bedtime" value={view.bedSpread === null ? null : spreadTile(view.bedSpread)} caption={`over ${REGULARITY_NIGHTS} nights`} />
          <MetricTile compact label="Wake" value={view.wakeSpread === null ? null : spreadTile(view.wakeSpread)} caption={`over ${REGULARITY_NIGHTS} nights`} />
          <MetricTile compact label="Usual hours" value={hours} caption={`over ${BEDTIME_NIGHTS} nights`} />
        </Grid>

        {view.nights.length === 0 ? (
          <AppText tone="muted">{`No nights in the last ${REGULARITY_NIGHTS} days, so there is nothing to compare yet.`}</AppText>
        ) : (
          <>
            <Card accessible accessibilityLabel={spokenCard(bedLine(view), bedBasis, wakeLine(view), wakeBasis)}>
              <AppText variant="heading">{bedLine(view)}</AppText>
              <AppText variant="caption" tone="muted">{bedBasis}</AppText>
              <AppText variant="heading">{wakeLine(view)}</AppText>
              <AppText variant="caption" tone="muted">{wakeBasis}</AppText>
            </Card>
            <Card>
              <AppText variant="heading">The nights</AppText>
              <AppText variant="caption" tone="muted">{`The last ${REGULARITY_NIGHTS} nights, in your timezone. A night with only part of the sleep recorded is left out.`}</AppText>
              {view.nights.map((night) => (
                <Stack key={night.date} direction="row" justify="space-between" accessible accessibilityLabel={nightLabel(night, timezone ?? undefined)}>
                  <AppText variant="label">{formatDateDisplay(night.date, 'short')}</AppText>
                  <AppText variant="caption" tone="muted" style={tabular}>
                    {night.bedAt ? formatTimeOfDay(night.bedAt, timezone ?? undefined) : '—'} to{' '}
                    {night.wakeAt ? formatTimeOfDay(night.wakeAt, timezone ?? undefined) : '—'}
                  </AppText>
                </Stack>
              ))}
            </Card>
            <AppText variant="caption" tone="muted">A comparison only: it is not a score, and nothing in the app reads it.</AppText>
          </>
        )}
      </>
    );
  }
}
