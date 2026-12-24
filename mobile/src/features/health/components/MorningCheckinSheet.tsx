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
import { checkinSpec, overlayCheckin, verdictSpec } from '../data/checkin';
import { verdictCopy, type StoredSleepVerdict } from '@trainingai/shared/health/sleep-verdict-copy';
import { formatHoursMinutes } from '@trainingai/shared/format/units';
const draftSchema = z.object({
  correction: z.number().int().min(1).max(5).nullable(),
  acknowledged: z.boolean(),
  illness: z.enum(['sick', 'alcohol', 'poor_sleep']).nullable(),
  edited: z.boolean(),
  // The answers the person tapped. Absent only on a draft kept by an earlier build.
  tapped: z.array(z.enum(['correction', 'illness'])).optional(),
});
type Draft = z.infer<typeof draftSchema>;
const initial: Draft = {
  correction: null,
  acknowledged: false,
  illness: null,
  edited: false,
  tapped: [],
};
// An earlier build's draft has no record of taps: an answer it holds counts as one.
const tappedIn = (value: Draft) =>
  value.tapped ??
  (['correction', 'illness'] as const).filter((key) => value[key] != null);
// A tapped answer stays the person's when the saved day arrives, on the value already shown too.
function keepTapped(seed: Draft, mine: Draft, saved: Draft): Draft {
  const merged = mergeDraft(seed, mine, saved);
  const tapped = tappedIn(mine);
  return {
    ...merged,
    correction: tapped.includes('correction') ? mine.correction : merged.correction,
    illness: tapped.includes('illness') ? mine.illness : merged.illness,
    tapped,
  };
}
export function MorningCheckinSheet({ onClose }: { onClose: () => void }) {
  const health = useHealthData();
  const saved = useWorkoutResource(checkinSpec(health.today));
  const announced = useWorkoutResource(verdictSpec(health.today));
  const pending = health.operations.filter(
    (op) => op.domain === 'day_checkins' && op.date === health.today,
  );
  const row = overlayCheckin(health.checkins[health.today] ?? saved.data, pending);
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
          illness: (row.illnessContext as Draft['illness']) ?? null,
        }
      : initial,
    { untouched: (value) => !value.edited, rebase: keepTapped },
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
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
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
      const value = draft.value;
      // Only what the person gave is sent, so an answer saved elsewhere stays, read or not (#5104).
      // Null goes only for a saved answer they took back.
      const tapped = tappedIn(value);
      const sleep = tapped.includes('correction') ? value.correction : null;
      const sleepTakenBack =
        tapped.includes('correction') && sleep == null && !!row?.sleepQualityFeelTouched;
      const illness =
        tapped.includes('illness') && (value.illness != null || row?.illnessContext != null);
      await store.saveCheckin(
        today,
        {
          phase: 'morning',
          sleepQualityFeelTouched: sleep != null,
          ...(sleep != null || sleepTakenBack ? { sleepQualityFeel: sleep } : {}),
          ...(illness ? { illnessContext: value.illness } : {}),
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
        // Closed during the write: the form is gone, so its stored draft goes here.
        await draft.resources?.clearDraft(`morning-checkin:${today}`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your check-in.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  const update = (patch: Partial<Draft>, tap?: 'correction' | 'illness') =>
    draft.setValue((value) => ({
      ...value,
      ...patch,
      tapped: tap ? [...new Set([...tappedIn(value), tap])] : value.tapped,
      edited: true,
    }));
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
                onChange={(correction) => update({ correction, acknowledged: false }, 'correction')}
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
            onChange={(illness) => update({ illness }, 'illness')}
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
