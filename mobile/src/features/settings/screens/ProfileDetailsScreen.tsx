import { useNutrition } from '../../nutrition/data/NutritionProvider';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { latestDisplayedBodyFat } from '@trainingai/shared/health/body-fat-display';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import {
  AppButton,
  AppText,
  Card,
  PageLayout,
  Picker,
  Skeleton,
  Stack,
  StatusIndicator,
  BodyStatus,
  TextField,
} from '../../../shared/ui';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { overviewRowsByDate } from '../data/overview-rows';
import { formatKg } from '@trainingai/shared/format/units';
import { profileSpec, metricValue, bodyOverviewSpec } from '../../health/data/models';
import { useHealthData } from '../../health/data/HealthDataProvider';
import { ProfileOverview } from '../components/ProfileOverview';
import {
  editProfileField,
  fillFromServer,
  keysToSaveOnBlur,
  markProfileSaved,
  profileFieldValue,
  profilePatch,
  timezoneOptions,
} from '../data/profile';
import { failureNotice } from '../../../core/reporting/index.ts';
// Name, birth year, height, sex and timezone are what the current app's Edit profile sheet and
// Profile details hold. Activity level and Fitness goal are on the Goals screen there, and here.
const FIELD_KEYS = ['displayName', 'heightCm', 'birthYear', 'sex', 'timezone'];
const schema = z.object({
  fields: z.record(z.string(), z.string()),
  dirty: z.array(z.string()),
});
export function ProfileDetailsScreen({
  onBack,
  openAccount,
  openClinical,
  openBaselines,
  openHealthBody,
}: {
  onBack: () => void;
  openAccount: () => void;
  openClinical: () => void;
  openBaselines: () => void;
  openHealthBody: () => void;
}) {
  const state = useWorkoutResource(profileSpec);
  const [form, setForm] = useState<FormStatus>(IDLE_FORM);
  return (
    <PageLayout
      title="Profile details"
      onBack={onBack}
      scroll
      actions={
        <StatusIndicator
          label="Profile"
          busy={state.refreshing || form.busy}
          error={state.error}
          message={form.saved ? 'Saved' : null}
          onRetry={state.refresh}
        />
      }
    >
      {!state.connected ? (
        <>
          <AppText>Sign in to view and edit your profile.</AppText>
          <AppButton title="Sign in" onPress={openAccount} />
        </>
      ) : state.data ? (
        <ProfileDetailsForm
          key={`${state.resources?.connection.origin}:${state.resources?.connection.userId}`}
          user={state.data.user}
          openClinical={openClinical}
          openBaselines={openBaselines}
          openHealthBody={openHealthBody}
          onStatus={setForm}
        />
      ) : (
        <Skeleton style={{ flex: 1 }} />
      )}
    </PageLayout>
  );
}
type FormStatus = { busy: boolean; saved: boolean };
const IDLE_FORM: FormStatus = { busy: false, saved: false };
function ProfileDetailsForm({
  user,
  openClinical,
  openBaselines,
  openHealthBody,
  onStatus,
}: {
  onStatus: (status: FormStatus) => void;
  user: z.infer<typeof profileSpec.schema>['user'];
  openClinical: () => void;
  openBaselines: () => void;
  openHealthBody: () => void;
}) {
  const nutrition = useNutrition();
  const health = useHealthData(),
    account = useAccountContext();
  const draft = useWorkoutDraft('profile-details', schema, {
    fields: Object.fromEntries(
      FIELD_KEYS.map((key) => [key, profileFieldValue(user, key)]),
    ),
    dirty: [],
  }, { untouched: (value) => value.dirty.length === 0 });
  const [saving, setSaving] = useState(0),
    [error, setError] = useState<string | null>(null),
    [saved, setSaved] = useState(false);
  // Busy and Saved show in the screen header, which keeps a fixed box; a row in the body would push
  // the field being typed in (mobile/AGENTS.md: status must not insert or remove rows).
  useEffect(() => {
    onStatus({ busy: saving > 0, saved });
  }, [onStatus, saving, saved]);
  const current = useRef(draft.value);
  current.current = draft.value;
  const setDraft = draft.setValue;
  const ready = draft.ready;
  useEffect(() => {
    if (!ready) return;
    setDraft((value) => {
      const fields = fillFromServer(value.fields, value.dirty, user, FIELD_KEYS);
      return JSON.stringify(fields) === JSON.stringify(value.fields)
        ? value
        : { ...value, fields };
    });
  }, [ready, setDraft, user]);
  function change(key: string, value: string, immediate = false) {
    const next = editProfileField(current.current, key, value);
    current.current = next;
    draft.setValue(next);
    setSaved(false);
    if (immediate) void save([key], next.fields);
  }
  /** Blur saves only a field that was edited; tapping in and out of one changes nothing. */
  function saveIfDirty(key: string) {
    const keys = keysToSaveOnBlur(current.current, key);
    if (keys.length) void save(keys);
  }
  async function save(keys = current.current.dirty, fields = current.current.fields) {
    if (!draft.ready || !draft.resources || !keys.length) return;
    let body;
    try {
      body = profilePatch(fields, keys, user.dateOfBirth);
    } catch {
      setError(
        'Check the edited fields. Height must be 50–300 cm, birth year four digits, and the timezone valid.',
      );
      return;
    }
    setSaving((x) => x + 1);
    setError(null);
    try {
      await draft.resources.write('PATCH', '/api/user/profile', body, [
        '/api/user/profile',
        '/api/nutrition',
        '/api/hr-profile',
        '/api/readiness',
        '/api/body-battery',
      ]);
      const next = markProfileSaved(current.current, keys, fields);
      current.current = next;
      draft.setValue(next);
      setSaved(!next.dirty.length);
      if ('timezone' in body) await account.retry();
    } catch (failure) {
      setError(
        failureNotice(
          'Could not save your profile. Your edits are saved on this phone; retry when connected.',
          failure,
        ),
      );
    } finally {
      setSaving((x) => Math.max(0, x - 1));
    }
  }
  const overview = useWorkoutResource(bodyOverviewSpec(health.today));
  const byDate = overviewRowsByDate(overview.data?.measuredLatest, health.body?.recent ?? []);
  const rows = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  const { value: fat } = latestDisplayedBodyFat(rows);
  const fatDate = rows.find((x) => latestDisplayedBodyFat([x]).value != null)?.date;
  const weight =
    health.body?.latestWeightKg ??
    overview.data?.latestWeightKg ??
    rows.find((x) => x.weightKg != null)?.weightKg;
  const weightDate =
    health.body?.latestWeightDate ??
    overview.data?.latestWeightDate ??
    rows.find((x) => x.weightKg != null)?.date;
  const f = draft.value.fields;
  return (
    <Stack gap="lg">
      <Card>
        <AppText variant="heading">Your details</AppText>
        <AppText variant="caption" tone="muted">
          Text fields save when you finish editing. Choices save immediately.
        </AppText>
        <BodyStatus
          label="Profile details"
          error={error ?? draft.error}
          onRetry={() => void save()}
        />
        <TextField
          label="Display name"
          editable={draft.ready}
          value={f.displayName}
          maxLength={100}
          onChangeText={(value) => change('displayName', value)}
          onBlur={() => saveIfDirty('displayName')}
        />
        <Picker
          label="Biological sex"
          value={f.sex}
          options={[
            { value: '', label: 'Not set' },
            ...[
              ['male', 'Male'],
              ['female', 'Female'],
              ['other', 'Other'],
            ].map(([value, label]) => ({ value, label })),
          ]}
          onChange={(value) => change('sex', value, true)}
        />
        <AppText variant="caption" tone="muted">
          Used for BMI and energy balance estimates
        </AppText>
        <TextField
          label="Birth year"
          editable={draft.ready}
          value={f.birthYear ?? ''}
          placeholder="1990"
          keyboardType="number-pad"
          maxLength={4}
          onChangeText={(value) => change('birthYear', value)}
          onBlur={() => saveIfDirty('birthYear')}
        />
        <TextField
          label="Height (cm)"
          editable={draft.ready}
          value={f.heightCm}
          placeholder="175"
          keyboardType="number-pad"
          onChangeText={(value) => change('heightCm', value)}
          onBlur={() => saveIfDirty('heightCm')}
        />
        <MeasurementRow
          label="Weight"
          value={weight == null ? null : formatKg(weight)}
          when={weightDate ? dayLabel(weightDate, health.today) : null}
          emptyLabel="No weigh-ins yet"
          action="Log a weigh-in"
          onAction={openHealthBody}
        />
        <MeasurementRow
          label="Body fat %"
          value={fat == null ? null : metricValue(fat, '%', 1)}
          when={fatDate ? dayLabel(fatDate, health.today) : null}
          emptyLabel="Not logged"
          action="Log body fat %"
          onAction={openHealthBody}
        />
        <Picker
          label="Timezone"
          searchable
          value={f.timezone || health.timezone}
          options={timezoneOptions(f.timezone || health.timezone)}
          onChange={(value) => change('timezone', value, true)}
        />
        <Picker
          label="Food search region"
          value={nutrition.region}
          options={[
            { value: 'AU', label: 'Australia' },
            { value: 'NZ', label: 'New Zealand' },
            { value: 'US', label: 'United States' },
            { value: 'GB', label: 'United Kingdom' },
            { value: 'CA', label: 'Canada' },
          ]}
          onChange={nutrition.setRegion}
        />
      </Card>
      <ProfileOverview openClinical={openClinical} openBaselines={openBaselines} />
    </Stack>
  );
}

function dayLabel(date: string, today: string) {
  return date === today ? 'Today' : formatDateDisplay(date);
}
/** A measured value with the day it was taken, and the way to log another: never an input. */
function MeasurementRow({
  label,
  value,
  when,
  emptyLabel,
  action,
  onAction,
}: {
  label: string;
  value: string | null;
  when: string | null;
  emptyLabel: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <Stack gap="xs">
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
      <Stack direction="row" align="center" justify="space-between">
        <AppText tone={value == null ? 'muted' : undefined} style={{ flex: 1 }}>
          {value == null ? emptyLabel : `${value}${when ? ` · ${when}` : ''}`}
        </AppText>
        <AppButton title={action} variant="surface" onPress={onAction} />
      </Stack>
    </Stack>
  );
}
