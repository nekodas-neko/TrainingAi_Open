import { failureLine } from '../../../core/sync/clock';
import { useState } from 'react';
import { z } from 'zod';
import {
  AppText,
  AppButton,
  Card,
  Disclosure,
  Stack,
  StatusIndicator,
  DateField,
  TextField,
} from '../../../shared/ui';
import { flipSign } from '../../../shared/decimal-input';
import { numericKeyboard } from '../../../shared/numeric-keyboard';
import { WorkoutLayout } from '../../workouts/components/WorkoutLayout';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { useHealthClock } from '../data/HealthDataProvider';
import { clinicalFields, type ClinicalField } from '../data/clinical-fields';
import {
  clinicalDraftSchema,
  clinicalPayload,
  rmrSpec,
  dexaSpec,
  rmrSchema,
  dexaSchema,
} from '../data/clinical';
import {
  CLINICAL_FIELD_FALLBACK,
  clinicalFieldProblem,
  requiredFieldValid,
  requiredLine,
} from '../data/clinical-ranges';
import { metricValue } from '../data/models';
import { dexaCaption, rmrCaption } from '../data/clinical-lines';
import { HealthViewReady } from '../components/HealthViewReady';
import { HealthResourceHeader } from '../components/HealthResourceHeader';
function SignToggle({ value, disabled, onPress }: { value: string; disabled: boolean; onPress: () => void }) {
  const negative = /^[-\u2212\u2013\u2012]/.test(value);
  return (
    <AppButton
      title="±"
      variant="surface"
      disabled={disabled}
      onPress={onPress}
      accessibilityLabel={negative ? 'Make positive' : 'Make negative'}
      style={{ minWidth: 48 }}
    />
  );
}
type Rmr = z.infer<typeof rmrSchema>;
type Dexa = z.infer<typeof dexaSchema>;
function ClinicalForm({
  kind,
  onSaved,
}: {
  kind: 'rmr' | 'dexa';
  onSaved: (record: Rmr | Dexa) => void;
}) {
  const { today, timezone } = useHealthClock();
  const date = kind === 'rmr' ? 'measuredOn' : 'scannedOn';
  const draft = useWorkoutDraft(`clinical:${kind}`, clinicalDraftSchema, { [date]: today });
  const required = draft.value[kind === 'rmr' ? 'rmrKcal' : 'pctFat'] ?? '';
  const requiredValid = requiredFieldValid(kind, required);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const set = (key: string, value: string) => {
    setSaved(false);
    draft.setValue((fields) => ({ ...fields, [key]: value }));
  };
  const field = (field: ClinicalField) => (
    <TextField
      key={field.key}
      label={`${field.label}${field.unit ? ` (${field.unit})` : ''}${field.required ? ', required' : ''}`}
      hint={field.hint}
      value={draft.value[field.key] ?? ''}
      error={
        issues[field.key] ??
        (touched[field.key]
          ? (clinicalFieldProblem(kind, field.key, draft.value[field.key] ?? '') ?? undefined)
          : undefined)
      }
      onChangeText={(value) => set(field.key, value)}
      onBlur={() => setTouched((t) => ({ ...t, [field.key]: true }))}
      keyboardType={field.text ? 'default' : numericKeyboard(field)}
      editable={draft.ready && !saving}
      multiline={field.key === 'notes'}
      trailing={
        field.signed && !field.text ? (
          <SignToggle
            value={draft.value[field.key] ?? ''}
            disabled={!draft.ready || saving}
            onPress={() => set(field.key, flipSign(draft.value[field.key] ?? ''))}
          />
        ) : undefined
      }
    />
  );
  async function save() {
    if (!draft.resources || !draft.ready || saving) {
      return;
    }
    setError(null);
    setIssues({});
    setSaving(true);
    setSaved(false);
    try {
      const payload = clinicalPayload(kind, draft.value);
      if (kind === 'dexa' && (!('pctFat' in payload) || payload.pctFat == null)) {
        setIssues({ pctFat: 'Enter total body fat from the scan.' });
        return;
      }
      await draft.resources.write(
        'POST',
        kind === 'rmr' ? rmrSpec.path : dexaSpec.path,
        payload,
        [
          rmrSpec.path,
          dexaSpec.path,
          '/api/body-metadata',
          '/api/nutrition/energy-balance',
          '/api/nutrition-goals/recommend',
        ],
      );
      onSaved(payload);
      setSaved(true);
      const retained = { ...draft.value };
      for (const group of Object.values(clinicalFields[kind])) {
        for (const f of group) {
          if (!f.text || f.key === 'notes') {
            retained[f.key] = '';
          }
        }
      }
      draft.setValue(retained);
    } catch (cause) {
      if (cause instanceof z.ZodError) {
        setIssues(
          Object.fromEntries(
            cause.issues.map((issue) => {
              const key = String(issue.path[0]);
              // Never the validator's own words: the box's sentence, or one plain line.
              return [key, clinicalFieldProblem(kind, key, draft.value[key] ?? '') ?? CLINICAL_FIELD_FALLBACK];
            }),
          ),
        );
        setError('Check the highlighted fields.');
      } else {
        setError(
          failureLine(cause, 'Could not save. Your draft is still here; check your connection and try again.'),
        );
      }
    } finally {
      setSaving(false);
    }
  }
  const status = (
    <StatusIndicator
      label="Clinical result"
      busy={!draft.ready || saving}
      error={error ?? draft.error}
      message={saved ? 'Saved to your account.' : null}
    />
  );
  return (
    <Stack gap="md">
      <Stack direction="row" align="center">
        <AppText variant="caption" tone="muted" style={{ flex: 1 }}>
          Enter values from your report
        </AppText>
        {status}
      </Stack>
      <DateField
        label={kind === 'rmr' ? 'Test date' : 'Scan date'}
        value={draft.value[date] ?? today}
        onChange={(value) => set(date, value)}
        timezone={timezone}
        error={issues[date]}
        disabled={!draft.ready || saving}
      />
      {clinicalFields[kind][''].map(field)}
      {kind === 'rmr' && (
        <AppText variant="caption" tone="muted">
          The app works from this test re-scaled onto your current lean mass, so its day-to-day
          resting rate can differ from the number entered.
        </AppText>
      )}
      {Object.entries(clinicalFields[kind])
        .filter(([title]) => title)
        .map(([title, fields]) => (
          <Disclosure
            key={`${title}:${fields.some((f) => issues[f.key])}`}
            title={title}
            defaultOpen={fields.some((f) => issues[f.key])}
          >
            <Stack gap="md">{fields.map(field)}</Stack>
          </Disclosure>
        ))}
      <AppButton
        title={kind === 'rmr' ? 'Save RMR test' : 'Save DEXA scan'}
        busy={saving}
        disabled={!draft.ready || !requiredValid}
        onPress={() => void save()}
      />
      {!requiredValid && (
        <AppText variant="caption" tone="muted">
          {requiredLine(kind)}
        </AppText>
      )}
    </Stack>
  );
}
export function ClinicalScreen({ onBack }: { onBack: () => void }) {
  const rmr = useWorkoutResource(rmrSpec);
  const dexa = useWorkoutResource(dexaSpec);
  const [savedRmr, setRmr] = useState<Rmr | null>(null);
  const [savedDexa, setDexa] = useState<Dexa | null>(null);
  const latestRmr = savedRmr ?? rmr.data?.tests[0];
  const latestDexa = savedDexa ?? dexa.data?.scans[0];
  return (
    <WorkoutLayout
      title="DEXA & RMR"
      onBack={onBack}
      backLabel="Back to More"
      actions={
        <StatusIndicator
          label="Clinical results"
          busy={rmr.loading || dexa.loading}
          error={rmr.error ?? dexa.error}
          onRetry={() => {
            rmr.refresh();
            dexa.refresh();
          }}
        />
      }
    >
      <AppText variant="caption" tone="muted">
        Results from a body-composition scan or a metabolic test. A measured resting rate
        replaces the app’s predicted one in your calorie target, and a scan calibrates your
        scale’s body-fat reading.
      </AppText>
      <HealthViewReady view="clinical" requests={[rmrSpec, dexaSpec]}>
        <Card>
          <HealthResourceHeader
            title="Resting metabolic rate"
            state={rmr}
            refresh={rmr.refresh}
          />
          {latestRmr ? (
            <>
              <AppText variant="title">{metricValue(latestRmr.rmrKcal, 'kcal/day')}</AppText>
              <AppText variant="caption" tone="muted">
                {rmrCaption(latestRmr)}
              </AppText>
              {latestRmr.ffmKgAtTest == null && (
                <AppText variant="caption" tone="muted">
                  No fat-free mass recorded, so this cannot be re-scaled as your lean mass
                  changes.
                </AppText>
              )}
            </>
          ) : (
            <AppText variant="caption" tone="muted">
              {rmr.error
                ? failureLine(rmr.error, 'Could not load your tests.')
                : 'No test stored — your calorie target is using a predicted rate.'}
            </AppText>
          )}
        </Card>
        <Card>
          <HealthResourceHeader title="Latest DEXA scan" state={dexa} refresh={dexa.refresh} />
          {latestDexa ? (
            <>
              <AppText variant="title">
                {metricValue(latestDexa.pctFat, '%', 1)} body fat
              </AppText>
              <AppText variant="caption" tone="muted">
                {dexaCaption(latestDexa)}
              </AppText>
            </>
          ) : (
            <AppText variant="caption" tone="muted">
              {dexa.error
                ? failureLine(dexa.error, 'Could not load your scans.')
                : 'No scan stored — nothing is calibrating your scale’s body-fat reading.'}
            </AppText>
          )}
        </Card>
        <Disclosure title="Add an RMR test" defaultOpen={!latestRmr}>
          <ClinicalForm
            kind="rmr"
            onSaved={(record) => {
              setRmr(record as Rmr);
              rmr.refresh();
            }}
          />
        </Disclosure>
        <Disclosure title="Add a DEXA scan" defaultOpen={!latestDexa}>
          <ClinicalForm
            kind="dexa"
            onSaved={(record) => {
              setDexa(record as Dexa);
              dexa.refresh();
            }}
          />
        </Disclosure>
      </HealthViewReady>
    </WorkoutLayout>
  );
}
