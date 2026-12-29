import { ACTIVITY_LEVELS, FITNESS_GOALS } from '@trainingai/shared/types/user';
import { ACTIVITY_LEVEL_LABELS, FITNESS_GOAL_LABELS } from '../data/goal-labels';
import { goalBoundSchema, wholeCalorieTarget } from '@trainingai/shared/validation/goal-bounds';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import {
  AppButton,
  AppText,
  Card,
  Disclosure,
  ListRow,
  PageLayout,
  Picker,
  Skeleton,
  Stack,
  StatusIndicator,
  BodyStatus,
  SwitchRow,
  TabPanel,
  TextField,
} from '../../../shared/ui';
import { energySpec } from '../../health/data/models';
import { GoalRecommendation } from '../../nutrition/components/GoalRecommendation';
import { NutritionTargets } from '../../nutrition/components/NutritionSettings';
import { useNutrition } from '../../nutrition/data/NutritionProvider';
import {
  useWorkoutResource,
  useWorkoutResources,
} from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { savedForm } from '../../workouts/data/draft-rules.ts';
import { failureNotice } from '../../../core/reporting/index.ts';
import { checked, RefusedValue, type FormWords } from '../../../core/validation/refused.ts';
import { formatKcal } from '@trainingai/shared/format/number';
const profile = z
  .object({
    displayName: z.string().nullish(),
    heightCm: z.number().nullish(),
    dateOfBirth: z.string().nullish(),
    sex: z.string().nullish(),
    activityLevel: z.string().nullish(),
    fitnessGoal: z.string().nullish(),
  })
  .passthrough();
const goals = z
  .object({
    stepsGoal: z.number().nullish(),
    stepsGoalType: z.string().nullish(),
    sleepGoalHours: z.number().nullish(),
    waterGoalMl: z.number().nullish(),
    waterGoalType: z.string().nullish(),
    targetWeightKg: z.number().nullish(),
    targetBfPct: z.number().nullish(),
    calorieGoal: z.number().nullish(),
    calorieGoalType: z.string().nullish(),
  })
  .passthrough();
const formSchema = z.object({
  profile: z.record(z.string(), z.string()),
  goals: z.record(z.string(), z.string()),
  own: z.boolean(),
});
const goalsBody = z.object({
  stepsGoal: goalBoundSchema('stepsGoal').nullable(),
  stepsGoalType: z.enum(['daily', 'weekly']),
  sleepGoalHours: z.number().min(0).max(24).nullable(),
  waterGoalMl: goalBoundSchema('waterGoalMl').nullable(),
  waterGoalType: z.enum(['daily', 'weekly']),
  targetWeightKg: z.number().min(20).max(500).nullable(),
  targetBfPct: z.number().min(0).max(70).nullable(),
  calorieGoal: goalBoundSchema('calorieGoal').nullable(),
  calorieGoalType: z.enum(['daily', 'own']),
});
const GOAL_WORDS: FormWords = {
  stepsGoal: { label: 'the steps goal' },
  sleepGoalHours: { label: 'the sleep goal in hours' },
  waterGoalMl: { label: 'the water goal in ml' },
  targetWeightKg: { label: 'the target weight in kg' },
  targetBfPct: { label: 'the target body fat %' },
  calorieGoal: { label: 'the calorie target' },
};
export function ProfileGoalsScreen({
  onBack,
  openProfile,
  openAccount,
}: {
  onBack: () => void;
  openProfile: () => void;
  openAccount: () => void;
}) {
  const n = useNutrition();
  const p = useWorkoutResource({
    path: '/api/user/profile',
    ttl: 300000,
    schema: z.object({ user: profile }),
  });
  const g = useWorkoutResource({ path: '/api/user/goals', ttl: 300000, schema: goals });
  const [form, setForm] = useState({ busy: false, saved: false });
  return (
    <PageLayout
      title="My goals"
      onBack={onBack}
      backLabel="Back to More"
      actions={
        <StatusIndicator
          label="Profile and goals"
          busy={p.loading || g.loading || form.busy}
          error={p.error ?? g.error}
          message={form.saved ? 'Saved' : null}
          onRetry={() => {
            p.refresh();
            g.refresh();
          }}
        />
      }
    >
      {!p.connected ? (
        <>
          <AppText>Sign in to edit your profile and goals.</AppText>
          <AppButton title="Sign in" onPress={openAccount} />
        </>
      ) : p.data && g.data ? (
        <ProfileGoalsForm
          key={n.store?.connection.userId}
          user={p.data.user}
          openProfile={openProfile}
          goals={g.data}
          onStatus={setForm}
          onSaved={() => {
            p.refresh();
            g.refresh();
          }}
        />
      ) : (
        <Stack>
          <Card>
            <Skeleton style={{ height: 240 }} />
          </Card>
          <Card>
            <Skeleton style={{ height: 240 }} />
          </Card>
        </Stack>
      )}
    </PageLayout>
  );
}
function ProfileGoalsForm({
  user,
  openProfile,
  goals: stored,
  onStatus,
  onSaved,
}: {
  onStatus: (status: { busy: boolean; saved: boolean }) => void;
  user: z.infer<typeof profile>;
  openProfile: () => void;
  goals: z.infer<typeof goals>;
  onSaved: () => void;
}) {
  const n = useNutrition();
  const resources = useWorkoutResources();
  const energy = useWorkoutResource(energySpec(n.today));
  const draft = useWorkoutDraft('profile-goals', formSchema, {
    profile: Object.fromEntries(
      ['displayName', 'heightCm', 'dateOfBirth', 'sex', 'activityLevel', 'fitnessGoal'].map(
        (k) => [k, user[k] == null ? '' : String(user[k])],
      ),
    ),
    goals: Object.fromEntries(
      [
        'stepsGoal',
        'stepsGoalType',
        'sleepGoalHours',
        'waterGoalMl',
        'waterGoalType',
        'targetWeightKg',
        'targetBfPct',
        'calorieGoal',
      ].map((k) => [
        k,
        stored[k] == null ? (k.endsWith('Type') ? 'daily' : '') : String(stored[k]),
      ]),
    ),
    own: stored.calorieGoalType === 'own',
  }, savedForm());
  const f = draft.value;
  const [targets, setTargets] = useState(false);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // Busy and Saved show in the screen header's fixed box, not as a row that pushes the buttons.
  useEffect(() => {
    onStatus({ busy, saved });
  }, [onStatus, busy, saved]);
  const setProfile = (k: string, v: string) => {
    setSaved(false);
    draft.setValue({ ...f, profile: { ...f.profile, [k]: v } });
  };
  const setGoal = (k: string, v: string) => {
    setSaved(false);
    draft.setValue({ ...f, goals: { ...f.goals, [k]: v } });
  };
  async function save() {
    setBusy(true);
    try {
      const body = checked(
        goalsBody,
        Object.fromEntries([
          ...[
            'stepsGoal',
            'sleepGoalHours',
            'waterGoalMl',
            'targetWeightKg',
            'targetBfPct',
          ].map((k) => {
            const n = f.goals[k]?.trim() ? Number(f.goals[k]) : null;
            return [k, k === 'waterGoalMl' && n != null ? Math.round(n) : n];
          }),
          ['stepsGoalType', f.goals.stepsGoalType],
          ['waterGoalType', f.goals.waterGoalType],
          [
            'calorieGoal',
            f.own && f.goals.calorieGoal?.trim()
              ? wholeCalorieTarget(Number(f.goals.calorieGoal))
              : null,
          ],
          ['calorieGoalType', f.own ? 'own' : 'daily'],
        ]),
        GOAL_WORDS,
      );
      await resources!.write('PATCH', '/api/user/goals', body, [
        '/api/user/goals',
        '/api/nutrition',
        '/api/body-metadata',
        '/api/progress-summary',
      ]);
      await resources!.write(
        'PATCH',
        '/api/user/profile',
        {
          fitnessGoal: f.profile.fitnessGoal || null,
          // Sent only when it differs from the server's current value, so an unchanged field is
          // not re-sent. A draft that differs from a newer server value is still sent.
          ...((f.profile.activityLevel ?? '') !== (user.activityLevel ?? '')
            ? { activityLevel: f.profile.activityLevel || null }
            : {}),
        },
        [
          '/api/user/profile',
          '/api/nutrition',
          // Activity level feeds the readiness payload's daily goals, as on Profile details.
          ...((f.profile.activityLevel ?? '') !== (user.activityLevel ?? '')
            ? ['/api/hr-profile', '/api/readiness', '/api/body-battery']
            : []),
        ],
      );
      await resources!.clearDraft('profile-goals');
      setError(null);
      setSaved(true);
      onSaved();
    } catch (failure) {
      setError(
        failure instanceof RefusedValue ? failure.message : failureNotice(
          'Could not save goals. Check the target values and retry when connected. Your edits are preserved.',
          failure,
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <TabPanel>
        <Card>
          <AppText variant="heading">{user.displayName ?? 'Your profile'}</AppText>
          <ListRow
            title="Edit profile"
            subtitle="Name, birth year, height, sex and timezone"
            onPress={openProfile}
          />
        </Card>
        <Card>
          <Stack direction="row" justify="space-between">
            <AppText variant="heading">My goals</AppText>
          </Stack>
          <Picker
            label="Fitness goal"
            value={f.profile.fitnessGoal}
            options={[
              { value: '', label: 'Not set' },
              ...FITNESS_GOALS.map((v) => ({ value: v, label: FITNESS_GOAL_LABELS[v] })),
            ]}
            onChange={(value) => setProfile('fitnessGoal', value)}
          />
          <Picker
            label="Activity level"
            value={f.profile.activityLevel}
            options={[
              { value: '', label: 'Not set' },
              ...ACTIVITY_LEVELS.map((v) => ({ value: v, label: ACTIVITY_LEVEL_LABELS[v] })),
            ]}
            onChange={(value) => setProfile('activityLevel', value)}
          />
          {[
            ['stepsGoal', 'Steps'],
            ['waterGoalMl', 'Water (ml)'],
            ['sleepGoalHours', 'Sleep (hours)'],
            ['targetWeightKg', 'Target weight (kg)'],
            ['targetBfPct', 'Target body fat (%)'],
          ].map(([k, label]) => (
            <Stack key={k}>
              <TextField
                label={label}
                keyboardType={k === 'stepsGoal' || k === 'waterGoalMl' ? 'number-pad' : 'decimal-pad'}
                value={f.goals[k]}
                onChangeText={(v) => setGoal(k, v)}
              />
              {(k === 'stepsGoal' || k === 'waterGoalMl') && (
                <Picker
                  label={label + ' period'}
                  value={f.goals[k === 'stepsGoal' ? 'stepsGoalType' : 'waterGoalType']}
                  options={[
                    { value: 'daily', label: 'Daily' },
                    { value: 'weekly', label: 'Weekly' },
                  ]}
                  onChange={(v) =>
                    setGoal(k === 'stepsGoal' ? 'stepsGoalType' : 'waterGoalType', v)
                  }
                />
              )}
            </Stack>
          ))}
          <Disclosure title="Calorie budget" defaultOpen>
            <AppText tone="muted">
              {energy.data?.balance?.budgetKcal == null
                ? 'Complete your profile to calculate a daily budget.'
                : `Today’s budget: ${formatKcal(energy.data.balance.budgetKcal)}`}
            </AppText>
            <SwitchRow
              label="Use my own calorie target"
              value={f.own}
              onValueChange={(own) => draft.setValue({ ...f, own })}
            />
            {f.own && (
              <TextField
                label="Own daily calorie target"
                keyboardType="number-pad"
                value={f.goals.calorieGoal}
                onChangeText={(v) => setGoal('calorieGoal', v)}
              />
            )}
            <AppText variant="caption" tone="muted">
              Without an own target, the daily budget follows resting rate, your goal and
              movement.
            </AppText>
          </Disclosure>
          <AppButton title="Macro targets" variant="surface" onPress={() => setTargets(true)} />
          <AppButton
            title="Save goals"
            busy={busy}
            disabled={!draft.ready}
            onPress={() => void save()}
          />
          <BodyStatus
            label="Goals"
            error={error ?? draft.error}
            onRetry={error ? () => void save() : undefined}
          />
          <AppButton
            title="Review my goals"
            variant="secondary"
            onPress={() => setReview(true)}
          />
        </Card>
      </TabPanel>
      {targets && <NutritionTargets onClose={() => setTargets(false)} />}
      {review && (
        <GoalRecommendation
          onClose={() => setReview(false)}
          onApplied={(changes) => {
            if (changes) {
              draft.setValue({
                ...f,
                goals: {
                  ...f.goals,
                  ...Object.fromEntries(
                    Object.entries(changes.goals).map(([key, value]) => [key, String(value)]),
                  ),
                },
                profile: {
                  ...f.profile,
                  ...(changes.activityLevel ? { activityLevel: changes.activityLevel } : {}),
                },
              });
            }
            onSaved();
          }}
        />
      )}
    </>
  );
}
