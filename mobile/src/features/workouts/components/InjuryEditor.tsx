import { capitalize } from '@trainingai/shared/format/capitalize';
import { z } from 'zod';
import { useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { todayInTz } from '@trainingai/shared/date-utils';
import { InjuryCreateSchema } from '@trainingai/shared/validation/injury';
import {
  AppButton,
  AppText,
  Notice,
  Picker,
  Stack,
  DateField,
  TextField,
  StableContent,
  StatusIndicator,
} from '../../../shared/ui';
import { useWorkoutResources } from '../data/WorkoutDataProvider';
import { injurySpec } from '../data/models';
import { useWorkoutAction } from '../data/useWorkoutAction';
import { refuseSecondActiveInjury, secondActiveInjuryMessage } from '../data/injury-area-guard';
import { injuryRefusal, type InjuryRefusal } from '../data/injury-refusal';
import { useWorkoutDraft } from '../data/useWorkoutDraft';
import { useWorkoutContext } from '../WorkoutProvider';

export type InjuryRecord = z.infer<typeof injurySpec.schema>[number];
const muscles = [
  'chest',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'abs',
  'obliques',
  'hip flexors',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'adductors',
  'traps',
  'upper back',
  'lats',
  'lower back',
];
const schema = z.object({
  muscleName: z.string(),
  severity: z.enum(['mild', 'moderate', 'severe']),
  notes: z.string().nullable(),
  startedDate: z.string(),
});
export function InjuryEditor({
  injury,
  injuries = [],
  onSaved,
  stable = false,
}: {
  injury?: InjuryRecord;
  /** The injuries on this phone, so a save into an area that already has an active one is refused (#4453). */
  injuries?: readonly InjuryRecord[];
  onSaved: () => void;
  stable?: boolean;
}) {
  const resources = useWorkoutResources();
  const workouts = useWorkoutContext();
  const action = useWorkoutAction();
  const [recordId] = useState(() => injury?.id ?? randomUUID());
  const key = `injury-editor:${injury?.id ?? 'new'}`;
  const draft = useWorkoutDraft(key, schema, {
    muscleName: injury?.muscleName ?? '',
    severity: injury?.severity ?? 'mild',
    notes: injury?.notes ?? null,
    startedDate: injury?.startedDate ?? todayInTz(workouts.timezone),
  });
  // A save the one-active-injury rule refuses (#4453). Kept apart from a failed save: this sheet shows
  // those as a status icon with the text behind a tap, and a refusal the person has to act on must be
  // readable where they are looking, above the button.
  const [refusal, setRefusal] = useState<string | null>(null);
  // What the schema refused, said under the field it is about (#4961).
  const [invalid, setInvalid] = useState<InjuryRefusal | null>(null);
  const fixed = (field: keyof InjuryRefusal) =>
    setInvalid((old) => (old ? { ...old, [field]: null } : null));
  async function save() {
    const taken = secondActiveInjuryMessage(injuries, {
      id: recordId,
      muscleName: draft.value.muscleName,
      current: injury,
    });
    setRefusal(taken);
    setInvalid(null);
    if (taken) return;
    await action.run(async () => {
      if (!resources) {
        throw new Error('Sign in to save this injury.');
      }
      const parsed = InjuryCreateSchema.safeParse({
        ...draft.value,
        notes: draft.value.notes?.trim() || null,
      });
      if (!parsed.success) {
        const why = injuryRefusal(parsed.error);
        setInvalid(why);
        if (why.other) throw new Error(why.other);
        return;
      }
      const body = parsed.data;
      refuseSecondActiveInjury(injuries, { id: recordId, muscleName: body.muscleName, current: injury });
      await resources.changes.saveInjury(
        { ...body, startedDate: draft.value.startedDate, notes: body.notes ?? null },
        recordId,
      );
      await resources.clearDraft(key);
      onSaved();
    });
  }
  if (!draft.ready && !stable) {
    return <AppText tone="muted">{draft.error ?? 'Loading saved draft…'}</AppText>;
  }
  return (
    <>
      {stable && (
        <StatusIndicator
          label="Injury draft"
          busy={!draft.ready && !draft.error}
          error={draft.error ?? action.error}
        />
      )}
      <StableContent loading={stable && !draft.ready}>
        {!stable && (draft.error || action.error) && (
          <Notice title="Injury record" message={draft.error ?? action.error!} />
        )}
        <Stack pointerEvents={!draft.ready || action.busy ? 'none' : 'auto'}>
          <Picker
            label="Muscle"
            value={draft.value.muscleName.toLowerCase()}
            options={[
              ...new Set([...muscles, ...(injury ? [injury.muscleName.toLowerCase()] : [])]),
            ].map((value) => ({ value, label: value }))}
            error={invalid?.muscle ?? undefined}
            onChange={(muscleName) => {
              setRefusal(null);
              fixed('muscle');
              draft.setValue({ ...draft.value, muscleName });
            }}
          />
          <Picker
            label="Severity"
            value={draft.value.severity}
            options={['mild', 'moderate', 'severe'].map((value) => ({
              value,
              label: capitalize(value),
            }))}
            onChange={(severity) =>
              draft.setValue({
                ...draft.value,
                severity: severity as typeof draft.value.severity,
              })
            }
          />
          <DateField
            label="Started date"
            value={draft.value.startedDate}
            error={invalid?.date ?? undefined}
            onChange={(startedDate) => {
              fixed('date');
              draft.setValue({ ...draft.value, startedDate });
            }}
            timezone={workouts.timezone}
          />
          <TextField
            label="Notes"
            multiline
            value={draft.value.notes ?? ''}
            error={invalid?.notes ?? undefined}
            onChangeText={(notes) => {
              fixed('notes');
              draft.setValue({ ...draft.value, notes });
            }}
            maxLength={1000}
          />
        </Stack>
        {refusal && <Notice title="Injury not saved" message={refusal} />}
        <AppButton
          title="Save Injury"
          busy={action.busy}
          disabled={!draft.ready}
          onPress={() => {
            void save();
          }}
        />
      </StableContent>
    </>
  );
}
