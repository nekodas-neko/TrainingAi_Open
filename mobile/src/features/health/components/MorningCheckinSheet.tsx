import { deviceHealthName } from '../../../integrations/device-health/platform';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { ILLNESS_CONTEXT_OPTIONS } from '@trainingai/shared/types/day-checkin';
import { morningScaleOptions } from '../data/morning-scale';
import {
  AppText,
  AppButton,
  Card,
  ChipPicker,
  Sheet,
  StatusIndicator,
  Skeleton,
} from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { mergeDraft } from '../../workouts/data/draft-rules.ts';
import { useHealthData } from '../data/HealthDataProvider';
import { carriedVsNormal, checkinSpec, verdictSpec } from '../data/checkin';
import { verdictCopy, type StoredSleepVerdict } from '@trainingai/shared/health/sleep-verdict-copy';
import { saveSleepValue } from '@trainingai/shared/checkin/save-sleep-value';
import { formatHoursMinutes } from '@trainingai/shared/format/units';
const draftSchema = z.object({
  correction: z.number().int().min(1).max(5).nullable(),
  acknowledged: z.boolean(),
  illness: z.enum(['sick', 'alcohol', 'poor_sleep']).nullable(),
  edited: z.boolean(),
});
const initial: z.infer<typeof draftSchema> = {
  correction: null,
  acknowledged: false,
  illness: null,
  edited: false,
};
export function MorningCheckinSheet({ onClose }: { onClose: () => void }) {
  const health = useHealthData();
  const saved = useWorkoutResource(checkinSpec(health.today));
  const announced = useWorkoutResource(verdictSpec(health.today));
  const pending = health.operations
    .filter((op) => op.domain === 'day_checkins' && op.date === health.today)
    .at(-1);
  const row = pending?.payload ?? health.checkins[health.today] ?? saved.data;
  // An answer not yet edited follows the saved check-in; an edited one stands.
  const draft = useWorkoutDraft(
    `morning-checkin:${health.today}`,
    draftSchema,
    row
      ? {
          ...initial,
          correction:
            row.sleepQualityFeelTouched && typeof row.sleepQualityFeel === 'number'
              ? row.sleepQualityFeel
              : null,
          illness: (row.illnessContext as (typeof initial)['illness']) ?? null,
        }
      : initial,
    { untouched: (value) => !value.edited, rebase: mergeDraft },
  );
  const [opened, setOpened] = useState(false);
  const [snapshot, setSnapshot] = useState<StoredSleepVerdict | null>(null);
  const contentReady = draft.ready && !saved.loading && !announced.loading;
  const announcedVerdict = announced.data?.verdict ?? null;
  // Takes the announced verdict once, when the sheet first has its content; `opened` stops any later change.
  useEffect(() => {
    if (contentReady && !opened) {
      setSnapshot(announcedVerdict);
      setOpened(true);
    }
  }, [contentReady, opened, announcedVerdict]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const localNight = health.sleep.find(
    (night) => night.date === health.today && night.localOnly,
  );
  const verdict = localNight ? null : opened ? snapshot : announcedVerdict;
  // Only the sleep card waits for the server's reads; this phone's own night needs neither (#5089).
  const sleepShown = opened || contentReady || !!localNight;
  const copy = verdict ? verdictCopy(verdict) : null;
  async function save() {
    if (!health.store || saving || !draft.ready) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // What is saved is what was on screen: a reading that had not arrived is neither announced
      // nor answered, and an answer already saved for today stays as it was.
      const announcedOnScreen = sleepShown ? verdict : null;
      const sleep =
        !sleepShown && draft.value.correction == null && typeof row?.sleepQualityFeel === 'number'
          ? { value: row.sleepQualityFeel, touched: !!row.sleepQualityFeelTouched }
          : saveSleepValue(draft.value.correction, announcedOnScreen);
      await health.store.saveCheckin(
        health.today,
        {
          phase: 'morning',
          perceivedRecovery: null,
          perceivedRecoveryTouched: false,
          sleepQualityFeel: sleep.value,
          sleepQualityFeelTouched: sleep.touched,
          illnessContext: draft.value.illness,
          ...carriedVsNormal(row),
          motivation: null,
          restingSoreness: null,
          wakeMood: null,
          soreMuscles: [],
          journal: null,
        },
        announcedOnScreen
          ? draft.value.correction != null
            ? 'corrected'
            : draft.value.acknowledged
              ? 'acknowledged'
              : undefined
          : undefined,
      );
      draft.setValue((value) => ({ ...value, edited: false }));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your check-in.');
    } finally {
      setSaving(false);
    }
  }
  const update = (patch: Partial<typeof initial>) =>
    draft.setValue((value) => ({ ...value, ...patch, edited: true }));
  return (
    <Sheet
      visible
      fullHeight
      title="Morning check-in"
      onClose={onClose}
      actions={
        <StatusIndicator
          label="Morning check-in"
          busy={!draft.ready || saved.loading || announced.loading}
          error={error ?? draft.error ?? (saved.data === null ? saved.error : null)}
          onRetry={() => {
            saved.refresh();
            announced.refresh();
          }}
        />
      }
      footer={
        <AppButton
          title="Save"
          busy={saving}
          disabled={!draft.ready || !health.ready || !health.store}
          onPress={() => void save()}
        />
      }
    >
      {draft.ready ? (
        <>
          {!sleepShown ? (
            <Skeleton style={{ height: 220 }} />
          ) : (copy || localNight) && (
            <Card>
              <AppText variant="caption">
                {copy?.line ??
                  `${formatHoursMinutes((localNight?.durationHours ?? 0) * 60)} sleep · ${deviceHealthName}`}
              </AppText>
              <ChipPicker
                label={
                  draft.value.correction == null
                    ? copy
                      ? 'Not right? Set it yourself'
                      : 'How did you sleep?'
                    : 'You set this'
                }
                value={draft.value.correction}
                options={morningScaleOptions('sleepQualityFeel')}
                disabled={!draft.ready}
                onChange={(correction) => update({ correction, acknowledged: false })}
              />
              {copy?.prominent && draft.value.correction == null && (
                <AppButton
                  title={draft.value.acknowledged ? 'Marked as right' : 'That’s right'}
                  variant="ghost"
                  onPress={() => update({ acknowledged: !draft.value.acknowledged })}
                />
              )}
            </Card>
          )}
          <ChipPicker
            label="Anything affecting today?"
            value={draft.value.illness}
            options={ILLNESS_CONTEXT_OPTIONS}
            disabled={!draft.ready}
            onChange={(illness) => update({ illness })}
          />
        </>
      ) : (
        <>
          <Skeleton style={{ height: 220 }} />
          <Skeleton style={{ height: 100 }} />
        </>
      )}
    </Sheet>
  );
}
