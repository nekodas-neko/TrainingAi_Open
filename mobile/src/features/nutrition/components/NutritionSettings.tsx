import { failureLine } from '../../../core/sync/clock.ts';
import { numberFromTyped } from '../../../shared/decimal-input';
import { mealTypeSubtitle, movedMealIds } from '../data/meal-type-rows';
import { targetsPayload } from '../data/targets-payload.ts';
import {
  caloriesFromMacros,
  carbsFromRemainder,
  MACRO_GOAL_TOLERANCE_KCAL,
} from '@trainingai/shared/nutrition/goal-recommendation';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  AppButton,
  AppText,
  Card,
  Grid,
  Icon,
  IconTileGrid,
  ListRow,
  NumericStepper,
  Picker,
  Sheet,
  Skeleton,
  Stack,
  StatusIndicator,
  SwitchRow,
  TextField,
} from '../../../shared/ui';
import { ApiError } from '../../account/api/client';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { savedForm } from '../../workouts/data/draft-rules.ts';
import { useNutrition, useNutritionSelector } from '../data/NutritionProvider';
import { mealTypeBody } from '../data/models';
import { MEAL_TYPE_ICON_CHOICES, mealTypeIconName } from './meal-type-icon-names';
import { GoalRecommendation } from './GoalRecommendation';
import { MealSharingCard } from './MealSharingCard';
import { NutritionReminders } from '../../platform/components/NutritionReminders';
import { ReminderPreferenceSwitch } from '../../platform/components/ReminderPreferenceSwitch';
import { formatKcal } from '@trainingai/shared/format/number';
const formSchema = z.object({
  name: z.string(),
  emoji: z.string(),
  timeStartHour: z.string(),
  timeEndHour: z.string(),
  required: z.boolean(),
  // The current app's "Remind me if not logged" (#3653). Defaulted so a draft saved before it parses.
  remindersEnabled: z.boolean().default(true),
});
const empty = {
  name: '',
  emoji: '🍽️',
  timeStartHour: '0',
  timeEndHour: '24',
  required: true,
  remindersEnabled: true,
};
export function NutritionSettings({ onClose }: { onClose: () => void }) {
  const n = useNutrition();
  const resources = useWorkoutResources();
  const [edit, setEdit] = useState<string | null>(null);
  const [seed, setSeed] = useState(empty);
  const [remove, setRemove] = useState<string | null>(null);
  const [reassign, setReassign] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const draft = useWorkoutDraft(
    `meal-type-editor:${edit ?? 'new'}`,
    formSchema,
    seed,
    edit && edit !== 'new' ? savedForm((d) => [d.name, d.emoji]) : undefined,
  );
  const f = draft.value;
  async function action(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await n.store?.refresh('mealTypes', n.today, true);
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.status === 409
          ? 'This group has food entries. Move them to another group before deleting it.'
          : failureLine(
              cause,
              remove !== null
                ? 'Could not delete this meal group. Check your connection and try again.'
                : 'Could not save. Your draft is preserved; retry when connected.',
            ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      visible
      fullHeight
      title={
        remove !== null
          ? 'Delete meal type'
          : edit === 'new'
            ? 'Add meal type'
            : edit !== null
              ? 'Edit meal type'
              : 'Nutrition settings'
      }
      onClose={() => {
        if (busy) {
          return;
        }
        setError(null);
        if (remove !== null) {
          setRemove(null);
        } else if (edit !== null) {
          setEdit(null);
        } else {
          onClose();
        }
      }}
      actions={
        <StatusIndicator
          label={
            remove !== null
              ? 'Delete meal group'
              : edit !== null
                ? 'Meal group'
                : 'Nutrition settings'
          }
          error={error ?? (edit !== null ? draft.error : n.errors.mealTypes)}
          busy={busy || (edit !== null && !draft.ready)}
        />
      }
    >
      {remove === null && edit === null ? (
        <>
          <AppText variant="eyebrow" tone="muted">
            Meal reminders
          </AppText>
          <ReminderPreferenceSwitch name="mealReminders" />
          <NutritionReminders kind="meal" />
          <AppText variant="eyebrow" tone="muted">
            Meal types
          </AppText>
          {n.view.mealTypes.map((mt, index) => (
            <Card key={mt.id}>
              <ListRow
                divider={false}
                title={mt.name}
                leading={<Icon name={mealTypeIconName(mt.emoji)} tone="brand" />}
                subtitle={mealTypeSubtitle(mt)}
                onPress={() => {
                  setError(null);
                  setSeed({
                    name: mt.name,
                    emoji: mt.emoji,
                    timeStartHour: String(mt.timeStartHour),
                    timeEndHour: String(mt.timeEndHour),
                    required: mt.required,
                    remindersEnabled: mt.remindersEnabled,
                  });
                  setEdit(mt.id);
                }}
              />
              <Stack direction="row">
                <AppButton
                  title="Move up"
                  variant="ghost"
                  disabled={busy || index === 0}
                  onPress={() =>
                    void action(() =>
                      resources!.write(
                        'PATCH',
                        '/api/nutrition/meal-types',
                        { orderedIds: movedMealIds(n.view.mealTypes.map((x) => x.id), index, 'up') },
                        ['/api/nutrition/meal-types'],
                      ),
                    )
                  }
                />
                {index < n.view.mealTypes.length - 1 && (
                <AppButton
                  title="Move down"
                  variant="ghost"
                  disabled={busy}
                  onPress={() =>
                    void action(() =>
                      resources!.write(
                        'PATCH',
                        '/api/nutrition/meal-types',
                        { orderedIds: movedMealIds(n.view.mealTypes.map((x) => x.id), index, 'down') },
                        ['/api/nutrition/meal-types'],
                      ),
                    )
                  }
                />
                )}
                <AppButton
                  title="Delete"
                  variant="danger"
                  disabled={busy}
                  accessibilityLabel={`Delete ${mt.name}`}
                  onPress={() => {
                    setError(null);
                    setRemove(mt.id);
                    setReassign('');
                  }}
                />
              </Stack>
            </Card>
          ))}
          <AppButton
            title="Add meal type"
            disabled={busy}
            onPress={() => {
              setError(null);
              setSeed(empty);
              setEdit('new');
            }}
          />
          <MealSharingCard />
        </>
      ) : edit !== null ? (
        <>
          <TextField
            label="Name"
            value={f.name}
            onChangeText={(name) => draft.setValue({ ...f, name })}
          />
          <AppText variant="label">Icon</AppText>
          <IconTileGrid
            options={MEAL_TYPE_ICON_CHOICES.map(({ emoji, label, icon }) => ({
              id: emoji,
              label,
              icon,
            }))}
            selectedId={f.emoji}
            onSelect={(emoji) => draft.setValue({ ...f, emoji })}
          />
          <Grid columns={2}>
            <NumericStepper
              label="Window starts (hour)"
              value={f.timeStartHour}
              min={0}
              max={23}
              onChange={(timeStartHour) => draft.setValue({ ...f, timeStartHour })}
            />
            <NumericStepper
              label="Window ends (hour)"
              value={f.timeEndHour}
              min={0}
              max={24}
              onChange={(timeEndHour) => draft.setValue({ ...f, timeEndHour })}
            />
          </Grid>
          <SwitchRow
            label="Remind me if not logged"
            value={f.remindersEnabled}
            onValueChange={(remindersEnabled) => draft.setValue({ ...f, remindersEnabled })}
          />
          <SwitchRow
            label="Required meal"
            value={f.required}
            onValueChange={(required) => draft.setValue({ ...f, required })}
          />
          <AppButton
            title="Save"
            disabled={!draft.ready}
            busy={busy}
            onPress={() =>
              void action(async () => {
                const existing = n.view.mealTypes.find((x) => x.id === edit);
                const payload = mealTypeBody.parse({
                  ...f,
                  timeStartHour: Number(f.timeStartHour),
                  timeEndHour: Number(f.timeEndHour),
                  sortOrder: existing?.sortOrder ?? n.view.mealTypes.length,
                });
                await resources!.write(
                  edit === 'new' ? 'POST' : 'PUT',
                  `/api/nutrition/meal-types${edit === 'new' ? '' : '/' + edit}`,
                  payload,
                  ['/api/nutrition/meal-types'],
                );
                setEdit(null);
              })
            }
          />
        </>
      ) : (
        <>
          <AppText>
            Delete {n.view.mealTypes.find((mt) => mt.id === remove)?.name ?? 'this meal group'}?
            If it has food entries, choose another group to keep them in. Empty groups can be
            deleted directly.
          </AppText>
          <Picker
            label="Move entries to"
            value={reassign}
            options={n.view.mealTypes
              .filter((mt) => mt.id !== remove)
              .map((mt) => ({ value: mt.id, label: mt.name }))}
            onChange={setReassign}
          />
          <AppButton
            title="Delete group"
            variant="danger"
            busy={busy}
            onPress={() =>
              void action(async () => {
                if (!resources?.connection.delete) {
                  throw new Error('Unavailable.');
                }
                await resources.connection.delete(
                  `/api/nutrition/meal-types/${remove}`,
                  {},
                  reassign ? { reassignTo: reassign } : undefined,
                );
                resources.invalidate(['/api/nutrition']);
                await n.store?.refresh('logs', n.date, true);
                setRemove(null);
              })
            }
          />
        </>
      )}
    </Sheet>
  );
}
function NutritionTargetsEditor({ onClose }: { onClose: () => void }) {
  const n = useNutrition();
  const resources = useWorkoutResources();
  const schema = z.record(z.string(), z.string());
  const draft = useWorkoutDraft(
    'nutrition-targets-editor',
    schema,
    Object.fromEntries(
      ['calories', 'proteinG', 'carbsG', 'fatG', 'fiberG'].map((key) => [
        key,
        n.view.targets[key] == null ? '' : String(n.view.targets[key]),
      ]),
    ),
    savedForm(),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const macros = {
    proteinG: numberFromTyped(draft.value.proteinG ?? '') || 0,
    carbsG: numberFromTyped(draft.value.carbsG ?? '') || 0,
    fatG: numberFromTyped(draft.value.fatG ?? '') || 0,
  };
  const implied = caloriesFromMacros(macros);
  const goal = numberFromTyped(draft.value.calories ?? '');
  const mismatch =
    goal > 0 && implied > 0 && Math.abs(implied - goal) > MACRO_GOAL_TOLERANCE_KCAL;
  return (
    <Sheet
      visible
      fullHeight
      title="Nutrition goals"
      onClose={onClose}
      actions={
        <StatusIndicator
          label="Nutrition goals"
          busy={busy || !draft.ready}
          error={error ?? draft.error}
        />
      }
    >
      <AppText tone="muted">Your daily targets</AppText>
      {['calories', 'proteinG', 'carbsG', 'fatG', 'fiberG'].map((key, i) => (
        <TextField
          key={key}
          label={['Calories (kcal)', 'Protein (g)', 'Carbs (g)', 'Fat (g)', 'Fibre (g)'][i]}
          keyboardType="decimal-pad"
          value={draft.value[key] ?? ''}
          onChangeText={(value) => draft.setValue({ ...draft.value, [key]: value })}
        />
      ))}
      <AppButton
        title="Save targets"
        disabled={!draft.ready}
        onPress={async () => {
          if (busy) {
            return;
          }
          setBusy(true);
          try {
            const payload = targetsPayload(draft.value);
            await n.store?.queueHttp('targets', n.today, payload);
            await resources?.clearDraft('nutrition-targets-editor');
            onClose();
          } catch {
            setError('Check the target amounts. Your draft is preserved.');
          } finally {
            setBusy(false);
          }
        }}
      />
      {mismatch && (
        <Card>
          <AppText>
            Your macros come to {formatKcal(implied)} —{' '}
            {Math.abs(Math.round(implied - goal))} {implied > goal ? 'more' : 'less'} than the
            calorie target.
          </AppText>
          <AppButton
            title={'Fit carbs to ' + formatKcal(goal)}
            variant="secondary"
            onPress={() =>
              draft.setValue({
                ...draft.value,
                carbsG: String(carbsFromRemainder(goal, macros.proteinG, macros.fatG)),
              })
            }
          />
        </Card>
      )}
      <AppButton
        title="Review recommended targets"
        variant="secondary"
        onPress={() => setReview(true)}
      />
      {review && (
        <GoalRecommendation
          onClose={() => setReview(false)}
          onApplied={() => {
            void resources?.clearDraft('nutrition-targets-editor').then(onClose);
          }}
        />
      )}
    </Sheet>
  );
}
export function NutritionTargets({ onClose }: { onClose: () => void }) {
  const n = useNutrition();
  const targetsLoading = useNutritionSelector((state) => state.loading.includes('targets'));
  // Refresh when the store is replaced; the latest refresh is read through a ref.
  const refreshRef = useRef(n.refresh);
  refreshRef.current = n.refresh;
  useEffect(() => {
    refreshRef.current();
  }, [n.store]);
  return n.loaded.includes('targets') ? (
    <NutritionTargetsEditor onClose={onClose} />
  ) : (
    <Sheet
      visible
      title="Nutrition goals"
      onClose={onClose}
      actions={
        <StatusIndicator
          label="Nutrition targets"
          busy={targetsLoading}
          error={n.errors.targets}
          onRetry={() => n.refresh(true)}
        />
      }
    >
      <Skeleton style={{ height: 240 }} />
    </Sheet>
  );
}
