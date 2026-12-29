import { useState } from 'react';
import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, SegmentedControl, Stack } from '../../../shared/ui';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from '../components/InlineRetry';
import { JoinedPage } from '../components/JoinedPage';
import { Part, type PartRead } from '../components/Part';
import { TwoColumns } from '../components/TwoColumns';
import { raceRunsSpec } from '../data/race-trial';
import { stillReading } from '../data/read-finished';
import { liftsWithin } from '../data/shared-reads';
import {
  DAY_FIGURES,
  FLOOR_NOTE,
  GROUP_LABEL,
  HOW_DIFFERENT,
  dayFigureText,
  summaryLine as trainingSummary,
  trainingDays,
  trainingLiftsSpec,
} from '../data/training-days';
import { useTrialGateWithRetry } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import {
  MIN_DAYS,
  WEEK_NIGHTS_QUERY,
  WINDOW_DAYS,
  ZERO_STEPS_RULE,
  metricLabel,
  sideText,
  summaryLine as weekendSummary,
  weekCountedDaysSpec,
  weekdayWeekend,
  windowRange,
  type MetricKey,
} from '../data/weekday-weekend';
import { yearRowsSpec } from '../data/year-rows';

const TABS = [
  { label: 'Weekend', value: 'weekend' as const },
  { label: 'Training day', value: 'training' as const },
];
/** Which read each figure is counted from, so one that failed takes only its own figures with it. */
const SOURCE: Record<MetricKey | 'hrv' | 'rhr', 'counted' | 'body' | 'sleep'> = {
  calories: 'counted',
  protein: 'counted',
  steps: 'body',
  sleep: 'sleep',
  bedtime: 'sleep',
  hrv: 'body',
  rhr: 'body',
};
const WORDS = { counted: 'your food days', body: 'your daily readings', sleep: 'your sleep' } as const;
type Source = keyof typeof WORDS;
const COLUMN = { weekday: 'Mon to Fri', weekend: 'Sat and Sun' } as const;

/**
 * Trial: the last 8 weeks two ways, each with its two groups side by side: the calendar (weekdays and weekends) and
 * what you did (training days and rest days). Read-only; a comparison. The lifts and runs are read only on the
 * Training day tab; the food days, daily readings and nights serve both and are read once.
 */
export function DayComparisonsTrialScreen({ onBack }: { onBack: () => void }) {
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('day-comparisons', today);
  const [tab, setTab] = useState<(typeof TABS)[number]['value']>('weekend');
  const counted = useTrialResource(weekCountedDaysSpec(today), gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  const lifts = useTrialResource(trainingLiftsSpec, tab === 'training' ? gate : 'loading');
  const runs = useTrialResource(raceRunsSpec, tab === 'training' ? gate : 'loading');

  // `measuredOverview: null` is the server saying its history read failed: no rows, never an empty history.
  const rows = body.data?.measuredOverview ?? null;
  const has: Record<Source, boolean> = { counted: !!counted.data, body: !!rows, sleep: !!sleep.data };
  const source: Record<Source, PartRead> = { counted, body, sleep };
  const shared = [counted, body, sleep];
  const sharedReading = shared.some(stillReading);
  const missing = (Object.keys(has) as Source[]).filter((key) => !has[key]);
  const reads = tab === 'training' ? [...shared, lifts, runs] : shared;
  const { from, to } = windowRange(today);
  const range = `${formatDateDisplay(from, 'short')} to ${formatDateDisplay(to, 'short')}`;

  /** A figure whose read has not answered says which, in its own card. */
  const unread = (key: MetricKey | 'hrv' | 'rhr', title: string) => {
    const text = stillReading(source[SOURCE[key]]) ? `Reading ${WORDS[SOURCE[key]]}…` : `Couldn’t read ${WORDS[SOURCE[key]]}.`;
    return (
      <Card key={key} accessible accessibilityLabel={`${title}: ${text}`}>
        <AppText variant="heading">{title}</AppText>
        <AppText tone="muted">{text}</AppText>
      </Card>
    );
  };
  const retryMissing =
    missing.length > 0 && !sharedReading ? (
      <InlineRetry failure={missing.map((key) => source[key].error)} message="Some of these figures could not be read." what="day comparisons" onRetry={() => missing.forEach((key) => source[key].refresh())} />
    ) : null;

  const weekendTab = () => {
    const result = weekdayWeekend(today, timezone, counted.data ?? [], rows ?? [], sleep.data ?? []);
    const read = result.metrics.filter((metric) => has[SOURCE[metric.key]]);
    return (
      <>
        {!sharedReading ? (
          <Card>
            <AppText variant="eyebrow" tone="muted">{range}</AppText>
            {read.length > 0 ? <AppText variant="heading">{weekendSummary(read)}</AppText> : null}
          </Card>
        ) : null}
        {result.metrics.map((metric) =>
          has[SOURCE[metric.key]] ? (
            <TwoColumns
              key={metric.key}
              title={metric.label}
              caption={`Counted on ${metric.basis}.`}
              columns={(['weekday', 'weekend'] as const).map((group) => ({ heading: COLUMN[group], text: sideText(metric, group) }))}
              label={metricLabel(metric)}
            />
          ) : (
            unread(metric.key, metric.label)
          ),
        )}
        {retryMissing}
        <AppText variant="caption" tone="muted">
          {`A group needs at least ${MIN_DAYS} days before its average shows. Calories and protein use only days marked complete. A night counts on the day you woke, with naps and nights marked partial left out. Today is left out. ${ZERO_STEPS_RULE} A comparison, not a score. Nothing in the app reads it.`}
        </AppText>
      </>
    );
  };

  // The split itself needs both: without the runs a run day would count as a rest day.
  const trainingTab = () => (
    <Part reads={[lifts, runs]} ready={!!lifts.data && !!runs.data} title="Couldn’t load your lifts and runs">
      {() => {
        const result = trainingDays(
          today,
          liftsWithin(lifts.data!.sessions, today, WINDOW_DAYS),
          runs.data!.activityLogs,
          counted.data ?? [],
          rows ?? [],
          sleep.data ?? [],
        );
        // A figure that could not be read is left out of the line, never counted as too few days.
        const readGroups = result.groups.map((g) => ({
          ...g,
          metrics: Object.fromEntries(
            Object.entries(g.metrics).map(([key, figure]) => [key, has[SOURCE[key as MetricKey]] ? figure : { ...figure, mean: null }]),
          ) as typeof g.metrics,
        }));
        const counts = result.groups.map((g) => `${GROUP_LABEL[g.group]}: ${plural(g.days, 'day', 'days')}`);
        return (
          <>
            <Card accessible accessibilityLabel={[...counts, !sharedReading && missing.length < 3 ? trainingSummary(readGroups) : null].filter(Boolean).join('. ')}>
              <AppText variant="eyebrow" tone="muted">{range}</AppText>
              <AppText variant="label">{counts.join(' · ')}</AppText>
              {!sharedReading && missing.length < 3 ? <AppText variant="heading">{trainingSummary(readGroups)}</AppText> : null}
            </Card>
            {DAY_FIGURES.map((figure) =>
              has[SOURCE[figure.key]] ? (
                <TwoColumns
                  key={figure.key}
                  title={figure.label}
                  columns={result.groups.map((g) => ({ heading: GROUP_LABEL[g.group], text: dayFigureText(g, figure.key) }))}
                  label={`${figure.label}: ${result.groups.map((g) => `${GROUP_LABEL[g.group].toLowerCase()} ${dayFigureText(g, figure.key)}`).join(', ')}.`}
                />
              ) : (
                unread(figure.key, figure.label)
              ),
            )}
            {retryMissing}
            <AppText variant="caption" tone="muted">{`${FLOOR_NOTE} ${ZERO_STEPS_RULE} ${HOW_DIFFERENT}`}</AppText>
          </>
        );
      }}
    </Part>
  );

  return (
    <JoinedPage title="Day comparisons" subtitle="Trial · last 8 weeks" onBack={onBack} gate={gate} retrySwitch={retry} reads={reads}>
      <SegmentedControl label="What to compare" value={tab} options={TABS} onChange={setTab} />
      <Stack key={tab} gap="lg">
        {tab === 'weekend' ? weekendTab() : trainingTab()}
      </Stack>
    </JoinedPage>
  );
}
