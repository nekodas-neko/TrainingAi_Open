import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, ConfirmationCard, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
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
  shoeRunsSpec,
  withShoe,
  withoutShoe,
  type ShoesState,
} from '../data/shoe-mileage';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';
import { ReadFailedCard } from '../components/ReadFailedCard';

/**
 * Trial: the distance of your runs since the day you started wearing a shoe you named. The names and dates are kept on
 * this phone and survive switching the Trial off. It sets no limit and gives no reminder.
 */
export function ShoeMileageTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('shoe-mileage', today);
  const runs = useTrialResource(shoeRunsSpec, gate);
  const stored = useTrialStored<ShoesState>(SHOES_KEY, readShoes, saveShoes, emptyShoes);
  const [name, setName] = useState('');
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const cards = runs.data ? shoeCards(runs.data.activityLogs, stored.value, today) : null;
  const shown = trialView({ gate, hasData: !!cards && stored.loaded, loading: runs.loading || !stored.loaded, empty: false });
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
  return (
    <PageLayout
      title="Shoe mileage"
      subtitle="Trial · your own start dates"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Shoe mileage" busy={runs.loading} error={runs.data ? runs.error : null} onRetry={runs.refresh} /> : undefined}
    >
      <TabPanel refreshing={runs.refreshing} onRefresh={gate === 'on' ? runs.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <>
              <TrialOff />
              {stored.loaded ? deleteShoes : null}
            </>
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !cards ? (
            <ReadFailedCard
              title="Couldn’t load your runs"
              loading={runs.refreshing}
              onRetry={runs.refresh}
            />
          ) : (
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
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
