import { useEffect, useMemo, useState } from 'react';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, SwitchRow, TabPanel, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { nutritionView } from '../../nutrition/data/NutritionStore';
import { useNutritionSelector, useNutritionStore } from '../../nutrition/data/NutritionProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import {
  CHECKLIST_KEY,
  CHECKLIST_LOCAL_NOTE,
  MAX_ITEM_CHARS,
  addItem,
  checklistFacts,
  emptyChecklist,
  itemCountText,
  lastFoodFact,
  readChecklist,
  removeItem,
  saveChecklist,
  sleepFact,
  tickedToday,
  toggleItem,
  type ChecklistState,
} from '../data/checklist';
import { liftingReadSpec } from '../data/shared-reads';
import { askForDays } from '../data/protein-store-reads';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

/**
 * Trial: a short list you write, ticked for today only, under four read-only facts for tonight (the session and
 * its usual length, time since the last food, last night's sleep, last time's top set of the first lift). The list
 * and ticks are kept on this phone under the account's key and stay when the Trial is switched off.
 */
export function ChecklistTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone, catalog } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('checklist', today);
  const lifts = useTrialResource(liftingReadSpec, gate);
  const sleep = useTrialResource(sleepSpec(today), gate);
  const stored = useTrialStored<ChecklistState>(CHECKLIST_KEY, readChecklist, saveChecklist, emptyChecklist);
  const store = useNutritionStore();
  const nutrition = useNutritionSelector((state) => state);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const yesterday = shiftDateStr(today, -1);
  useEffect(() => {
    askForDays(store, [yesterday, today], gate);
  }, [gate, store, today, yesterday]);

  const state = stored.value;
  const ticked = tickedToday(state, today);
  const next = catalog && !catalog.recommendation.isRestDay ? catalog.program?.sessions.find((s) => s.id === catalog.recommendation.sessionId) : undefined;
  const facts = useMemo(() => {
    const food = lastFoodFact(
      [yesterday, today].map((date) => ({
        date,
        held: nutrition.loaded.includes(`logs:${date}`) || nutrition.data.days[date] !== undefined,
        loggedAt: nutritionView(nutrition, date).logs.map((log) => String(log.loggedAt)),
      })),
      Date.now(),
    );
    const first = next?.exercises[0];
    return checklistFacts({
      session: next
        ? {
            id: next.id,
            name: next.name,
            firstLift: first ? { name: first.name, lastWeights: first.lastWeights, lastReps: first.lastReps, lastDate: first.lastDate } : null,
          }
        : null,
      lifts: lifts.data ? lifts.data.sessions : null,
      food,
      sleep: sleepFact(sleep.data, today),
      now: Date.now(),
      ticked: state.items.filter((item) => ticked.has(item.id)).length,
      total: state.items.length,
    });
  }, [nutrition, next, lifts.data, sleep.data, state, ticked, today, yesterday]);
  const readsBusy = (lifts.loading && !lifts.data) || (sleep.loading && !sleep.data);
  const shown = trialView({ gate, hasData: stored.loaded, loading: !stored.loaded, empty: false });
  const refresh = () => {
    lifts.refresh();
    sleep.refresh();
  };
  const add = () => {
    const result = addItem(state, draft);
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    setError(null);
    setDraft('');
    stored.change(result.state);
  };
  return (
    <PageLayout title="Pre-session checklist" subtitle="Trial · tonight" onBack={onBack}>
      <TabPanel refreshing={lifts.refreshing || sleep.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard error title="Couldn’t open your list" message="Close this screen and open it again." />
          ) : (
            <>
              <Card accessible accessibilityLabel={readsBusy ? 'Reading tonight’s facts' : facts.label}>
                <Stack gap="xs">
                  <AppText variant="heading">Tonight</AppText>
                  {readsBusy ? (
                    <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
                  ) : (
                    <>
                      <AppText style={{ fontVariant: ['tabular-nums'] }}>{facts.session}</AppText>
                      <AppText style={{ fontVariant: ['tabular-nums'] }}>{facts.food}</AppText>
                      <AppText style={{ fontVariant: ['tabular-nums'] }}>{facts.sleep}</AppText>
                      {facts.topSet ? <AppText style={{ fontVariant: ['tabular-nums'] }}>{facts.topSet}</AppText> : null}
                      <AppText style={{ fontVariant: ['tabular-nums'] }}>{facts.ticks}</AppText>
                    </>
                  )}
                </Stack>
              </Card>
              <Card>
                <AppText variant="heading">Your list</AppText>
                {state.items.length === 0 ? <AppText tone="muted">Add what you want to remember before a session.</AppText> : null}
                {state.items.map((item) => (
                  <Stack key={item.id} gap="xs">
                    <SwitchRow label={item.text} value={ticked.has(item.id)} onValueChange={() => stored.change(toggleItem(state, item.id, today))} />
                    <AppButton title={`Remove ${item.text}`} variant="surface" onPress={() => stored.change(removeItem(state, item.id))} />
                  </Stack>
                ))}
                <TextField
                  label="New item"
                  value={draft}
                  onChangeText={(text) => {
                    setDraft(text);
                    setError(null);
                  }}
                  maxLength={MAX_ITEM_CHARS}
                  placeholder="For example, water bottle"
                  hint={`${draft.length} of ${MAX_ITEM_CHARS} characters, ${itemCountText(state.items.length)}`}
                />
                {error ? <AppText variant="caption" tone="danger" accessibilityRole="alert">{error}</AppText> : null}
                <AppButton title="Add item" variant="surface" disabled={draft.trim() === ''} onPress={add} />
              </Card>
              {stored.saveFailed ? (
                <AppText variant="caption" tone="danger" accessibilityRole="alert">
                  Couldn’t save that on this phone. Try again.
                </AppText>
              ) : null}
              <AppText variant="caption" tone="muted">{CHECKLIST_LOCAL_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
