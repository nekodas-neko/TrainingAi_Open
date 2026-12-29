import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { READING_NIGHTS_QUERY, READING_NOTE, READING_WEEKS, hasReadings, movementLine, readingWeeks, weekLabel, weekText } from '../data/resting-hr-readings';
import { spokenCard } from '../data/spoken';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { ANCHORS_NOTE, anchorRows, anchorsSpec } from '../data/zone-anchors';
import { FigureRow } from './FigureRow';
import type { MealsTab as OpenTab } from './meals-tab';
import { ReadFailedCard } from './ReadFailedCard';

/**
 * Zones, "Where they come from": the max and resting heart rate the zones are built on, from the heart-rate profile,
 * and 8 weeks of the day's resting reading beside the night's lowest and average. The two parts read and fail apart,
 * and only while the tab is open.
 */
export function useZoneSourcesTab(gate: TrialGate, today: string): OpenTab {
  const { theme } = useTheme();
  const profile = useTrialResource(anchorsSpec, gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...READING_NIGHTS_QUERY } }, gate);
  const anchors = profile.data ? anchorRows(profile.data) : null;
  const measured = body.data?.measuredOverview;
  // The three readings are only set side by side with both of their reads: never a row from fewer sources.
  const view = measured && sleep.data ? readingWeeks(today, measured, sleep.data) : null;
  const reads = [profile, body, sleep];
  const failing = reads.find((r) => r.error)?.error ?? null;
  const skeleton = (
    <Card>
      <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
    </Card>
  );
  const anchorsShown = trialView({ gate, hasData: !!anchors, loading: profile.loading, empty: false });
  const weeksShown = trialView({ gate, hasData: !!view, loading: body.loading || sleep.loading, empty: !!view && !hasReadings(view) });
  const retryWeeks = () => {
    body.refresh();
    sleep.refresh();
  };
  const movement = view ? movementLine(view) : null;
  return {
    subtitle: 'Trial · heart rate',
    busy: reads.some((r) => r.loading),
    error: anchors || view ? failing : null,
    refreshing: reads.some((r) => r.refreshing),
    refresh: () => reads.forEach((r) => r.refresh()),
    body: () => (
      <>
        <Stack key="anchors" gap="lg">
          {anchorsShown === 'loading' ? (
            skeleton
          ) : !anchors ? (
            <ReadFailedCard failure={profile.error} title="Couldn’t load your heart-rate profile" loading={profile.refreshing} onRetry={profile.refresh} />
          ) : (
            <>
              <Card>
                <Stack gap="md">
                  {anchors.map((row) => (
                    <FigureRow key={row.key} title={row.title} lines={[row.text]} label={row.label} />
                  ))}
                </Stack>
              </Card>
              <AppText variant="caption" tone="muted">{ANCHORS_NOTE}</AppText>
            </>
          )}
        </Stack>
        <Stack key="readings" gap="lg">
          {weeksShown === 'loading' ? (
            skeleton
          ) : !view ? (
            <ReadFailedCard failure={[body.error, sleep.error]} title="Couldn’t load your heart rate" actionLabel="Retry heart rate readings" loading={body.refreshing || sleep.refreshing} onRetry={retryWeeks} />
          ) : weeksShown === 'empty' ? (
            <AppText tone="muted">{`No resting heart rate in the last ${READING_WEEKS} weeks. Once it has been recorded, each week’s figures show here.`}</AppText>
          ) : (
            <>
              <Card>
                <AppText variant="heading">{`Resting readings, last ${READING_WEEKS} weeks`}</AppText>
                <AppText variant="caption" tone="muted">Newest first. Each week is 7 days; today is not counted.</AppText>
                {movement ? (
                  <Stack accessible accessibilityLabel={spokenCard(movement)}>
                    <AppText variant="label">{movement}</AppText>
                  </Stack>
                ) : null}
                <Stack gap="md">
                  {[...view.weeks].reverse().map((week) => (
                    <FigureRow key={week.from} title={weekLabel(week)} lines={[weekText(week)]} label={`${weekLabel(week)}: ${weekText(week)}`} />
                  ))}
                </Stack>
              </Card>
              <AppText variant="caption" tone="muted">{READING_NOTE}</AppText>
            </>
          )}
        </Stack>
      </>
    ),
  };
}
