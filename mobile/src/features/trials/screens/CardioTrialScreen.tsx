import { useState } from 'react';
import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import {
  AppButton,
  AppText,
  BarChart,
  Card,
  ChipPicker,
  ConfirmationCard,
  PageLayout,
  Skeleton,
  Stack,
  StatusIndicator,
  TabPanel,
  TextField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
import { BAR_WEEKS, CARDIO_NOTE, CARDIO_WEEKS, otherCardio, otherCardioSpec, totalCard, typeBars, weekCard } from '../data/other-cardio';
import {
  DELETE_SHOES_CONFIRM,
  SHOES_EMPTY,
  SHOES_KEY,
  SHOES_LOCAL_NOTE,
  SHOES_NOTE,
  SHOE_NAME_MAX,
  emptyShoes,
  readShoes,
  saveShoes,
  shoeCards,
  shoeError,
  unmeasuredShoeCards,
  withShoe,
  withoutShoe,
  type ShoesState,
} from '../data/shoe-mileage';
import { trialView } from '../data/trial-state';
import { useTrialGateWithRetry } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

const tabular = { fontVariant: ['tabular-nums' as const] };

/**
 * Trial: every recorded activity that is not a run, one type at a time by week, then the distance run in each pair of
 * shoes you named. One read of the last 90 days of activities serves both. The shoes are kept on this phone and are
 * not tied to that read: with no walk or ride logged, or the read failed, they can still be seen, added and removed.
 */
export function CardioTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('cardio', today);
  const logs = useTrialResource(otherCardioSpec, gate);
  const stored = useTrialStored<ShoesState>(SHOES_KEY, readShoes, saveShoes, emptyShoes);
  const [chosen, setChosen] = useState<string | null>(null);
  const [everyWeek, setEveryWeek] = useState(false);
  const [name, setName] = useState('');
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const rows = logs.data?.activityLogs ?? null;
  const shown = trialView({ gate, hasData: !!rows, loading: logs.loading, empty: false });
  const add = () => {
    const problem = shoeError(stored.value, name, date, today);
    setError(problem);
    if (problem) return;
    stored.change(withShoe(stored.value, name, date));
    setName('');
  };
  // The shoes stay when the Trial is off, so "Delete my shoes" is reachable there too.
  const deleteShoes =
    stored.value.length > 0 ? (
      confirming ? (
        <ConfirmationCard
          message={DELETE_SHOES_CONFIRM}
          confirmLabel="Delete my shoes"
          cancelLabel="Keep them"
          danger
          onConfirm={() => {
            stored.change(emptyShoes());
            setConfirming(false);
          }}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <AppButton title="Delete my shoes" variant="danger" onPress={() => setConfirming(true)} />
      )
    ) : null;
  const skeleton = (
    <Card>
      <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
    </Card>
  );
  const failed = <ReadFailedCard title="Couldn’t load your activities" loading={logs.refreshing} onRetry={gate === 'failed' ? retry : logs.refresh} />;
  return (
    <PageLayout
      title="Other cardio"
      subtitle={`Trial · last ${CARDIO_WEEKS} weeks`}
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Other cardio" busy={logs.loading} error={rows ? logs.error : null} onRetry={logs.refresh} /> : undefined}
    >
      <TabPanel refreshing={logs.refreshing} onRefresh={gate === 'on' ? logs.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <>
              <TrialOff />
              {stored.loaded ? deleteShoes : null}
            </>
          ) : gate !== 'on' ? (
            shown === 'loading' ? skeleton : failed
          ) : (
            <>
              {cardio()}
              {shoes()}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );

  function cardio() {
    if (!rows) return shown === 'loading' ? skeleton : failed;
    const result = otherCardio(rows, today);
    if (result.sessions === 0)
      return <AppText tone="muted">{`No other cardio in the last ${CARDIO_WEEKS} weeks. Record a walk, ride or swim, or let one sync in, and it shows here.`}</AppText>;
    const type = result.total.some((t) => t.type === chosen) ? chosen! : result.total[0].type;
    const bars = typeBars(result, type);
    const total = totalCard(result.total);
    return (
      <>
        {/* A second tap on the chosen chip keeps it. */}
        <ChipPicker label="Kind of cardio" showLabel={false} value={type} options={result.total.map((t) => ({ label: t.type, value: t.type }))} onChange={(next) => next && setChosen(next)} />
        <Card key={type}>
          <AppText variant="heading">{`${type}, last ${BAR_WEEKS} weeks`}</AppText>
          <BarChart
            label={`${type} ${bars.what} by week, last ${BAR_WEEKS} weeks`}
            unit={bars.unit}
            height={theme.sizes.weekVolumeChart}
            yAxis
            bars={bars.weeks.map((week) => ({
              label: `${Number(week.weekStart.slice(8))}/${Number(week.weekStart.slice(5, 7))}`,
              accessibleLabel: `Week of ${formatDateDisplay(week.weekStart, 'short')}`,
              value: week.value,
              spokenValue: week.spoken,
              colors: [theme.colors.brand],
            }))}
          />
          {bars.metric === 'sessions' ? null : (
            <AppText variant="caption" tone="muted">{`The bars show ${bars.what}; a session saved without it adds nothing to its bar.`}</AppText>
          )}
        </Card>
        <Card accessible accessibilityLabel={total.label}>
          <AppText variant="heading">{total.title}</AppText>
          <Stack gap="xs">
            {total.lines.map((line) => (
              <AppText key={line} style={tabular}>{line}</AppText>
            ))}
          </Stack>
        </Card>
        <AppButton
          title={everyWeek ? 'Hide the weeks' : `Show all ${CARDIO_WEEKS} weeks`}
          variant="surface"
          accessibilityState={{ expanded: everyWeek }}
          onPress={() => setEveryWeek(!everyWeek)}
        />
        {everyWeek
          ? result.weeks.map((week, index) => {
              const card = weekCard(week, index === 0);
              return (
                <Card key={card.key} accessible accessibilityLabel={card.label}>
                  <AppText variant="label">{card.title}</AppText>
                  {card.lines.map((line) => (
                    <AppText key={line} variant="caption" tone="muted" style={tabular}>{line}</AppText>
                  ))}
                </Card>
              );
            })
          : null}
        <AppText variant="caption" tone="muted">{CARDIO_NOTE}</AppText>
      </>
    );
  }

  function shoes() {
    if (stored.failed) return <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />;
    if (!stored.loaded) return skeleton;
    const cards = rows
      ? shoeCards(rows, stored.value, today)
      : unmeasuredShoeCards(stored.value, shown === 'loading' ? 'The distance is loading.' : 'The distance could not be loaded.');
    return (
      <>
        <Card>
          <AppText variant="heading">Add a shoe</AppText>
          <TextField label="Shoe name" value={name} onChangeText={setName} maxLength={SHOE_NAME_MAX} placeholder="Road shoes" />
          <TextField label="Start date (year-month-day)" value={date} onChangeText={setDate} placeholder="2026-11-03" />
          {error ? <AppText tone="muted">{error}</AppText> : null}
          <AppButton title="Add shoe" variant="surface" onPress={add} />
        </Card>
        {cards.length === 0 ? <AppText tone="muted">{SHOES_EMPTY}</AppText> : null}
        {cards.map((card) => (
          <Stack key={card.name} gap="sm">
            <GroupCard title={card.title} count={card.count} lines={card.lines} label={card.spoken} />
            <AppButton
              title="Remove this shoe"
              accessibilityLabel={`Remove ${card.name}`}
              variant="surface"
              onPress={() => stored.change(withoutShoe(stored.value, card.name))}
            />
          </Stack>
        ))}
        {stored.saveFailed ? <SaveFailedNote /> : null}
        {deleteShoes}
        <AppText variant="caption" tone="muted">{SHOES_NOTE}</AppText>
        <AppText variant="caption" tone="muted">{SHOES_LOCAL_NOTE}</AppText>
      </>
    );
  }
}
