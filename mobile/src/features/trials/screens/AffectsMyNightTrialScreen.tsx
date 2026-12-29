import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, ChipPicker, PageLayout, SegmentedControl, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { FigureRow } from '../components/FigureRow';
import { GroupCard } from '../components/GroupCard';
import { InlineRetry } from '../components/InlineRetry';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { groupRow, hoursByDate, tagRows, type NightRow } from '../data/affects-night';
import { behaviourDaysSpec } from '../data/behaviour-trial';
import { gapLines, lastMeal, leftOutLines, mealSleepSpec, NIGHTS as MEAL_NIGHTS } from '../data/last-meal';
import { lateLeftOutLines, lateSessions, NIGHTS as LATE_NIGHTS, sessionGapLines } from '../data/late-sessions';
import { refreshAll } from '../data/refresh-all';
import { liftingReadSpec } from '../data/shared-reads';
import { TAGGED_NOTE, leftOutLines as tagLeftOutLines, tagLines, tagView } from '../data/tagged-mornings';
import { HRV_GLOSS } from '../data/terms';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { WEEK_NIGHTS_QUERY } from '../data/weekday-weekend';
import { yearRowsSpec } from '../data/year-rows';

type Tab = 'meal' | 'session' | 'tag';
type Show = 'sleep' | 'other';
const TABS = [
  { label: 'Last meal', value: 'meal' as const },
  { label: 'Late session', value: 'session' as const },
  { label: 'A tag', value: 'tag' as const },
];
const MEAL_NOTE = `The gap is from the last food you logged that evening, at the time you ate it, to when you fell asleep. Only food eaten from midday on counts. A group needs at least 5 nights before a figure is shown. This shows what happened, not what causes it. Nothing in the app reads it. ${HRV_GLOSS}`;
const SESSION_NOTE = `The gap is from the end of the last lifting session that evening, from midday on, to when you fell asleep. A group needs at least 5 nights before a figure is shown. This shows what happened, not what causes it. Nothing in the app reads it. ${HRV_GLOSS}`;

/**
 * Trial: nights after a late meal, a late session or a tagged day, compared the same way. Each group of nights is one
 * row with its sleep hours and its count; a second choice shows the other figures. Only the open tab is read.
 */
export function AffectsMyNightTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('affects-my-night', today);
  const [tab, setTab] = useState<Tab>('meal');
  const [show, setShow] = useState<Show>('sleep');
  const only = (wanted: Tab) => (tab === wanted ? gate : 'loading');
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  const meals = useTrialResource(mealSleepSpec, only('meal'));
  const lifts = useTrialResource(liftingReadSpec, only('session'));
  const days = useTrialResource(behaviourDaysSpec, only('tag'));
  const body = useTrialResource(yearRowsSpec(today), only('tag'));
  const reads = tab === 'meal' ? [meals, sleep] : tab === 'session' ? [lifts, sleep] : [days, body, sleep];
  const busy = reads.some((read) => read.loading);
  const refreshing = reads.some((read) => read.refreshing);
  const refresh = refreshAll(...reads);

  const waiting = (
    <Card>
      <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
    </Card>
  );
  const failed = (title: string) => <ReadFailedCard failure={reads.map((read) => read.error)} title={title} loading={refreshing} onRetry={refresh} />;
  const noSleep = sleep.error && !sleep.data ? <InlineRetry failure={sleep.error} message="Couldn’t load your sleep, so sleep hours are missing." onRetry={sleep.refresh} what="sleep hours" /> : null;
  const sleepWaiting = !sleep.data && !sleep.error ? <AppText variant="caption" tone="muted">Sleep hours are still loading.</AppText> : null;
  const lines = (items: readonly string[]) => items.map((line) => <AppText key={line} tone="muted">{line}</AppText>);
  const rowsCard = (rows: readonly NightRow[], heading: string) => (
    <Card>
      <AppText variant="caption" tone="muted">{heading}</AppText>
      <Stack gap="md">
        {rows.map((row) => (
          <FigureRow key={`${tab}:${row.key}`} title={row.title} value={row.value} lines={row.note ? [row.count, row.note] : [row.count]} label={row.label} />
        ))}
      </Stack>
    </Card>
  );

  function mealTab() {
    const result = meals.data ? lastMeal(meals.data.nights, today, sleep.data ? hoursByDate(sleep.data) : new Map()) : null;
    if (!result) return meals.error || gate === 'failed' ? failed('Couldn’t load your nights') : waiting;
    return (
      <>
        {show === 'sleep' ? (
          <>
            {rowsCard(result.groups.map((g) => groupRow(g.group, gapLines(g).title, g, g.metrics.sleep, !!sleep.data)), 'Average sleep in each group')}
            {sleepWaiting}
            {noSleep}
          </>
        ) : (
          result.groups.map((g) => {
            const words = gapLines(g);
            return <GroupCard key={`meal:${g.group}`} title={words.title} count={plural(g.days, 'night', 'nights')} lines={words.lines} label={words.label} />;
          })
        )}
        {lines(leftOutLines(result))}
        <AppText variant="caption" tone="muted">{`The last ${MEAL_NIGHTS} nights. ${MEAL_NOTE}`}</AppText>
      </>
    );
  }

  function sessionTab() {
    // Both reads are needed: a night grouped without its sessions would read as "no session".
    const result = lifts.data && sleep.data ? lateSessions(lifts.data.sessions, sleep.data, today, timezone) : null;
    if (!result) return gate === 'failed' || (lifts.error && !lifts.data) || (sleep.error && !sleep.data) ? failed('Couldn’t load your nights') : waiting;
    return (
      <>
        {show === 'sleep'
          ? rowsCard(result.groups.map((g) => groupRow(g.group, sessionGapLines(g).title, g, g.metrics.sleep, true)), 'Average sleep in each group')
          : result.groups.map((g) => {
              const words = sessionGapLines(g);
              return <GroupCard key={`session:${g.group}`} title={words.title} count={plural(g.days, 'night', 'nights')} lines={words.lines} label={words.label} />;
            })}
        {lines(lateLeftOutLines(result))}
        <AppText variant="caption" tone="muted">{`The last ${LATE_NIGHTS} nights. ${SESSION_NOTE}`}</AppText>
      </>
    );
  }

  function tagTab() {
    // `measuredOverview: null` is the server saying its history read failed: shown as a failure, not as no readings.
    const history = body.data?.measuredOverview ?? null;
    const view = days.data && history ? tagView(days.data.days, history, sleep.data ?? null) : null;
    if (!view) return gate === 'failed' || (days.error && !days.data) || (body.error && !body.data) || (body.data && !history) ? failed('Couldn’t load your mornings') : waiting;
    if (view.comparisons.every((c) => c.tagged === 0))
      return (
        <>
          <StateCard title="No tagged mornings yet" message="Once you have ticked “Alcohol last night” or “Travel / poor sleep environment” in the morning check-in, those mornings are set beside the others here." />
          {lines(tagLeftOutLines(view))}
        </>
      );
    return (
      <>
        {show === 'sleep'
          ? rowsCard(view.comparisons.flatMap((c) => tagRows(c, !!sleep.data)), 'Median time asleep in each group')
          : view.comparisons.map((c) => {
              const words = tagLines(c);
              // Without the sleep nights there is no time asleep to count, so its line is left out, not shown as none.
              const shownLines = sleep.data ? words.lines : words.lines.filter((line) => !line.startsWith('Time asleep'));
              const label = shownLines.length === words.lines.length ? words.label : `${words.title}. ${words.count} ${shownLines.join('. ')}.`;
              return <GroupCard key={`tag:${c.tag}`} title={words.title} count={words.count} lines={shownLines} label={label} />;
            })}
        {sleepWaiting}
        {noSleep}
        {lines(tagLeftOutLines(view))}
        <AppText variant="caption" tone="muted">{TAGGED_NOTE}</AppText>
      </>
    );
  }

  return (
    <PageLayout
      title="What affects my night"
      subtitle="Trial · one comparison at a time"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="What affects my night" busy={busy} error={reads.find((read) => read.data && read.error)?.error ?? null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : (
            <>
              <SegmentedControl label="What to compare" value={tab} options={TABS} onChange={setTab} />
              <ChipPicker
                label="Figures"
                value={show}
                options={[
                  { label: 'Sleep hours', value: 'sleep' as const },
                  { label: 'Other figures', value: 'other' as const },
                ]}
                onChange={(value) => value && setShow(value)}
              />
              <Stack key={tab} gap="lg">
                {tab === 'meal' ? mealTab() : tab === 'session' ? sessionTab() : tagTab()}
              </Stack>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
