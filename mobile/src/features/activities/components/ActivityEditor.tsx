import { z } from 'zod';
import { deriveEndTime } from '@trainingai/shared/validation/activity-log';
import { AppButton, Sheet, StatusIndicator, TextField } from '../../../shared/ui';
import { ActivityDistanceField } from './ActivityDistanceField';
import { saveRefusal } from '../data/save-refusal';
import type { HealthActivity } from '../../health/components/ActivityDetails';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { savedForm } from '../../workouts/data/draft-rules.ts';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { profileSpec } from '../../health/data/models';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { savableStepEstimate, treadmillSteps } from '../data/guidance';
import { useState } from 'react';
import { useActivities } from '../data/ActivityProvider';
const schema = z.object({
  title: z.string(),
  duration: z.string(),
  distance: z.string(),
  notes: z.string(),
});
export function ActivityEditor({ log, onClose }: { log: HealthActivity; onClose: () => void }) {
  const profile = useWorkoutResource(profileSpec);
  const activity = useActivities(),
    action = useWorkoutAction();
  const [distanceError, setDistanceError] = useState<string | null>(null),
    [durationError, setDurationError] = useState<string | null>(null);
  const draft = useWorkoutDraft(`activity-edit:${log.id}`, schema, {
    title: log.title ?? log.activityType,
    duration: log.durationMin?.toString() ?? '',
    distance: log.distanceKm?.toString() ?? '',
    notes: log.notes ?? '',
  }, savedForm((d) => [d.title, d.notes]));
  return (
    <Sheet visible title="Edit activity" onClose={onClose}>
      <StatusIndicator
        label="Activity editor"
        busy={action.busy}
        error={action.error ?? draft.error}
      />
      {(['title', 'duration', 'distance', 'notes'] as const).map((key) => {
        const label = {
          title: 'Title',
          duration: 'Duration (min)',
          distance: 'Distance (km)',
          notes: 'Notes (optional)',
        }[key];
        const onChange = (value: string) => {
          if (key === 'distance' || key === 'duration') setDistanceError(null);
          if (key === 'duration') setDurationError(null);
          draft.setValue((old) => ({ ...old, [key]: value }));
        };
        return key === 'distance' ? (
          <ActivityDistanceField
            key={key}
            label={label}
            value={draft.value[key]}
            error={distanceError}
            onChange={onChange}
            maxLength={20}
          />
        ) : (
          <TextField
            key={key}
            label={label}
            value={draft.value[key]}
            error={key === 'duration' ? (durationError ?? undefined) : undefined}
            keyboardType={key === 'duration' ? 'decimal-pad' : 'default'}
            maxLength={key === 'notes' ? 1000 : key === 'title' ? 120 : 20}
            onChangeText={onChange}
          />
        );
      })}
      <AppButton
        title="Save changes"
        busy={action.busy}
        disabled={!activity.ready || !draft.ready}
        onPress={() =>
          void action.run(async () => {
            setDistanceError(null);
            setDurationError(null);
            const value = draft.value;
            const payload: Record<string, unknown> = {
              ...Object.fromEntries(Object.entries(log).filter(([, value]) => value != null)),
              title: value.title.trim(),
              notes: value.notes.trim() || undefined,
              durationMin: value.duration.trim()
                ? Number(value.duration.replace(',', '.'))
                : undefined,
              distanceKm: value.distance.trim()
                ? Number(value.distance.replace(',', '.'))
                : undefined,
            };
            if (
              payload.durationMin !== log.durationMin ||
              payload.distanceKm !== log.distanceKm
            ) {
              delete payload.avgPaceSecPerKm;
              delete payload.caloriesBurned;
              if (log.activityType === 'treadmill' && !log.cadenceSource) {
                payload.steps = savableStepEstimate(
                  treadmillSteps(
                    payload.distanceKm as number | undefined,
                    profile.data?.user.heightCm,
                  ),
                  payload.durationMin as number | undefined,
                );
              }
            }
            if (!(Number(payload.caloriesBurned) > 0)) {
              delete payload.caloriesBurned;
            }
            try {
              await activity.store!.saveRecord(
                {
                  ...payload,
                  endTime: deriveEndTime(
                    log.startTime ?? undefined,
                    payload.durationMin as number | undefined,
                    undefined,
                  ),
                },
                log,
              );
            } catch (cause) {
              const refusal = saveRefusal(
                cause,
                Number(payload.durationMin) > 0 ? Number(payload.durationMin) : 0,
                'Could not save this change.',
              );
              setDistanceError(refusal.distance);
              setDurationError(refusal.duration);
              // Those are said under their fields; the header only speaks for anything else.
              if (refusal.other) throw new Error(refusal.other);
              return;
            }
            onClose();
          })
        }
      />
    </Sheet>
  );
}
