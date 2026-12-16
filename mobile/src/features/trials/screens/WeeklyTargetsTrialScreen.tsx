import { useState } from 'react';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, ChipPicker, PageLayout, ProgressBar, Skeleton, Stack, StateCard, StatusIndicator, TabPanel, TextField, TimeField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { usePlatformIntegrations } from '../../platform/PlatformProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { mileageRunsSpec } from '../data/run-mileage';
import { countedReadSpec, liftingReadSpec } from '../data/shared-reads';
import { trialView, trialsAccountKey } from '../data/trial-state';
import {
  REMINDER_NOTE,
  WEEKDAY_NAMES,
  WEEKDAY_ORDER,
  WEEKLY_REMINDER_KEY,
  announceWeeklyReminder,
  emptyReminderState,
  readReminderState,
  reminderLine,
  saveReminderState,
  type ReminderState,
} from '../data/weekly-reminder';
import {
  TARGET_KEYS,
  TARGET_LABEL,
  WEEKLY_LOCAL_NOTE,
  WEEKLY_TARGETS_KEY,
  WEEKLY_TARGETS_NOTE,
  emptyWeeklyTargets,
  readWeeklyTargets,
  saveWeeklyTargets,
  targetFromInput,
  targetRow,
  weekProgress,
  type TargetKey,
  type WeeklyTargets,
} from '../data/weekly-targets';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

const UNIT_HINT: Record<TargetKey, string> = {
  sessions: 'whole number, 1 to 14',
  runKm: 'kilometres, above 0 and up to 500',
  completeDays: 'whole number, 1 to 7',
};

/** One target: its figures and bar, and the field that sets or clears it. */
function TargetCard({
  keyName,
  row,
  onSet,
  onClear,
  hasTarget,
}: {
  keyName: TargetKey;
  row: ReturnType<typeof targetRow>;
  hasTarget: boolean;
  onSet: (value: number) => void;
  onClear: () => void;
}) {
  const [draft, setDraft] = useState('');
  const typed = targetFromInput(keyName, draft);
  return (
    <Card>
      <Stack gap="xs" accessible accessibilityLabel={row.label}>
        <AppText variant="heading">{row.title}</AppText>
        <AppText style={{ fontVariant: ['tabular-nums'] }}>{row.text}</AppText>
        <ProgressBar value={row.fraction} />
        <AppText variant="caption" tone="muted">{row.left}</AppText>
        <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>{row.last}</AppText>
      </Stack>
      <TextField
        label={`${TARGET_LABEL[keyName]} target`}
        value={draft}
        onChangeText={setDraft}
        keyboardType={keyName === 'runKm' ? 'decimal-pad' : 'number-pad'}
        placeholder={`${UNIT_HINT[keyName]}`}
      />
      {draft.trim() !== '' && typed === null ? <AppText tone="muted">{`Enter a ${UNIT_HINT[keyName]}.`}</AppText> : null}
      <AppButton
        title={`Set ${TARGET_LABEL[keyName].toLowerCase()} target`}
        variant="surface"
        disabled={typed === null}
        onPress={() => {
          if (typed === null) return;
          onSet(typed);
          setDraft('');
        }}
      />
      {hasTarget ? <AppButton title={`Clear ${TARGET_LABEL[keyName].toLowerCase()} target`} variant="surface" onPress={onClear} /> : null}
    </Card>
  );
}

/** The optional reminder: a day and a time, set or cleared here; the alert plan follows the saved choice. */
function ReminderCard({ timezone, gate }: { timezone: string; gate: 'on' | 'off' | 'loading' }) {
  const stored = useTrialStored<ReminderState>(WEEKLY_REMINDER_KEY, readReminderState, saveReminderState, emptyReminderState);
  const connection = useAccountContext().dataReader;
  const { enableAlerts } = usePlatformIntegrations();
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const [weekday, setWeekday] = useState(0);
  const [time, setTime] = useState('18:00');
  const [permissionNote, setPermissionNote] = useState<string | null>(null);
  const current = stored.value.reminder;
  const apply = (reminder: ReminderState['reminder']) => {
    stored.change({ reminder });
    announceWeeklyReminder(accountKey, reminder);
  };
  return (
    <Card>
      <Stack gap="xs" accessible accessibilityLabel={current ? `Reminder: ${reminderLine(current)}, check the week` : 'No reminder set'}>
        <AppText variant="heading">Reminder</AppText>
        <AppText style={{ fontVariant: ['tabular-nums'] }}>{current ? `${reminderLine(current)}: check the week` : 'No reminder set'}</AppText>
      </Stack>
      <ChipPicker
        label="Reminder day"
        value={weekday}
        options={WEEKDAY_ORDER.map((day) => ({ label: WEEKDAY_NAMES[day].slice(0, 3), value: day, accessibilityLabel: WEEKDAY_NAMES[day] }))}
        onChange={(value) => setWeekday(value ?? 0)}
        horizontal
      />
      <TimeField label="Reminder time" value={time} onChange={setTime} timezone={timezone} />
      <AppButton
        title={current ? 'Change reminder' : 'Set reminder'}
        variant="surface"
        disabled={gate !== 'on' || !stored.loaded}
        onPress={() => {
          setPermissionNote(null);
          apply({ weekday, time });
          // The reminder is saved either way; without permission the phone cannot sound it.
          void enableAlerts().catch(() => setPermissionNote('Allow notifications in phone settings so the phone can sound this reminder.'));
        }}
      />
      {current ? <AppButton title="Clear reminder" variant="surface" onPress={() => apply(null)} /> : null}
      {permissionNote ? <AppText variant="caption" tone="danger" accessibilityRole="alert">{permissionNote}</AppText> : null}
      <AppText variant="caption" tone="muted">{REMINDER_NOTE}</AppText>
    </Card>
  );
}

/**
 * Trial: three targets for the week (lifting sessions, run kilometres, days food logging was marked complete),
 * with this week's figure, the days left and last week's. Targets are kept on this phone under the account's
 * key and survive switching the Trial off. It reads three lists other Trials read; nothing is sent.
 */
export function WeeklyTargetsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('weekly-targets', today);
  const lifts = useTrialResource(liftingReadSpec, gate);
  const runs = useTrialResource(mileageRunsSpec, gate);
  const counted = useTrialResource(countedReadSpec(today), gate);
  const stored = useTrialStored<WeeklyTargets>(WEEKLY_TARGETS_KEY, readWeeklyTargets, saveWeeklyTargets, emptyWeeklyTargets);
  // All three reads are needed: a week with one missing would read as zero.
  const progress =
    lifts.data && runs.data && counted.data
      ? weekProgress(stored.value, today, lifts.data.sessions, runs.data.activityLogs, counted.data)
      : null;
  const busy = lifts.loading || runs.loading || counted.loading || !stored.loaded;
  const shown = trialView({ gate, hasData: !!progress && stored.loaded, loading: busy, empty: false });
  const refresh = () => {
    lifts.refresh();
    runs.refresh();
    counted.refresh();
  };
  const set = (key: TargetKey, value: number | null) => stored.change({ ...stored.value, [key]: value });
  return (
    <PageLayout
      title="Weekly targets"
      subtitle="Trial · this week"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Weekly targets" busy={busy} error={progress ? (lifts.error ?? runs.error ?? counted.error) : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={lifts.refreshing || runs.refreshing || counted.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !progress ? (
            <StateCard
              error
              title="Couldn’t load your week"
              message="Check your connection and try again."
              action="Retry"
              loading={lifts.refreshing || runs.refreshing || counted.refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              {TARGET_KEYS.map((key) => (
                <TargetCard
                  key={key}
                  keyName={key}
                  row={targetRow(key, progress[key], progress.daysLeft)}
                  hasTarget={stored.value[key] !== null}
                  onSet={(value) => set(key, value)}
                  onClear={() => set(key, null)}
                />
              ))}
              <ReminderCard timezone={timezone} gate={gate} />
              {stored.saveFailed ? (
                <AppText variant="caption" tone="danger" accessibilityRole="alert">
                  Couldn’t save that on this phone. Try again.
                </AppText>
              ) : null}
              <AppText variant="caption" tone="muted">{WEEKLY_TARGETS_NOTE}</AppText>
              <AppText variant="caption" tone="muted">{WEEKLY_LOCAL_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
