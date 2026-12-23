import { deviceHealthName } from '../../../integrations/device-health/platform';
import { useEffect, useRef, useState } from 'react';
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
import { connectivity } from '../../../core/sync/Connectivity';
import { carriedVsNormal, checkinSpec, verdictSpec } from '../data/checkin';
import { verdictCopy, type StoredSleepVerdict } from '@trainingai/shared/health/sleep-verdict-copy';
import { saveSleepValue } from '@trainingai/shared/checkin/save-sleep-value';
import { formatHoursMinutes } from '@trainingai/shared/format/units';
/** The longest Save waits for today's saved answers before it goes without them. */
const SAVED_ANSWERS_WAIT_MS = 4_000;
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
  // Today's saved answers are still on their way. A save replaces the whole row, so one made now
  // would blank the answers it has not seen (#5089).
  const unread =
    !pending && !health.checkins[health.today] && !saved.error && (saved.loading || saved.refreshing);
  // What the form holds now, for a save that waited.
  const latest = useRef({ today: health.today, value: draft.value, row });
  latest.current = { today: health.today, value: draft.value, row };
  const endWait = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!unread) endWait.current?.();
  }, [unread]);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      endWait.current?.();
    };
  }, []);
  const waitForSaved = () =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        endWait.current = null;
        resolve();
      };
      const timer = setTimeout(done, SAVED_ANSWERS_WAIT_MS);
      endWait.current = done;
    });
  // A ref, because two taps in one frame both see `saving` as false.
  const busy = useRef(false);
  async function save() {
    const { store, today } = health;
    if (!store || busy.current || !draft.ready) {
      return;
    }
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      // A reading that was not on screen at the press is neither announced nor answered.
      const announcedOnScreen = sleepShown ? verdict : null;
      let form = latest.current;
      if (unread && !connectivity.isOffline()) {
        await waitForSaved();
        if (latest.current.today === today) form = latest.current;
      }
      const { value, row } = form;
      // An answer already saved for today stays as it was where the sleep card was not seen.
      const sleep =
        !sleepShown && value.correction == null && typeof row?.sleepQualityFeel === 'number'
          ? { value: row.sleepQualityFeel, touched: !!row.sleepQualityFeelTouched }
          : saveSleepValue(value.correction, announcedOnScreen);
      await store.saveCheckin(
        today,
        {
          phase: 'morning',
          perceivedRecovery: null,
          perceivedRecoveryTouched: false,
          sleepQualityFeel: sleep.value,
          sleepQualityFeelTouched: sleep.touched,
          illnessContext: value.illness,
          ...carriedVsNormal(row),
          motivation: null,
          restingSoreness: null,
          wakeMood: null,
          soreMuscles: [],
          journal: null,
        },
        announcedOnScreen
          ? value.correction != null
            ? 'corrected'
            : value.acknowledged
              ? 'acknowledged'
              : undefined
          : undefined,
      );
      if (open.current) {
        draft.setValue((value) => ({ ...value, edited: false }));
        onClose();
      } else {
        // Closed while it waited: the form is gone, so its stored draft goes here.
        await draft.resources?.clearDraft(`morning-checkin:${today}`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your check-in.');
    } finally {
      busy.current = false;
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
