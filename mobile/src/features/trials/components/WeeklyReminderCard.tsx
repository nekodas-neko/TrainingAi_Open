import { useState } from 'react';
import { AppButton, AppText, Card, ChipPicker, Stack, TimeField } from '../../../shared/ui';
import { useAccountContext } from '../../account/AccountProvider';
import { usePlatformIntegrations } from '../../platform/PlatformProvider';
import { trialsAccountKey, type TrialGate } from '../data/trial-state';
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
import { useTrialStored } from '../data/useTrialStored';
import { SaveFailedNote } from './SaveFailedNote';
import { StoredFailedCard } from './StoredFailedCard';

const QUIET_LINE = 'Paused, because Weekly targets was off. Change the reminder to turn it on.';

/** The optional reminder: a day and a time, set or cleared here; the alert plan follows the saved choice. */
export function WeeklyReminderCard({
  timezone,
  gate,
  quiet,
  onResume,
}: {
  timezone: string;
  gate: TrialGate;
  /** The join left the saved reminder unplanned: Weekly targets was off. */
  quiet?: boolean;
  onResume?: () => void;
}) {
  const stored = useTrialStored<ReminderState>(WEEKLY_REMINDER_KEY, readReminderState, saveReminderState, emptyReminderState);
  const connection = useAccountContext().dataReader;
  const { enableAlerts } = usePlatformIntegrations();
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const [weekday, setWeekday] = useState(0);
  const [time, setTime] = useState('18:00');
  const [permissionNote, setPermissionNote] = useState<string | null>(null);
  const current = stored.value.reminder;
  const apply = (reminder: ReminderState['reminder']) => {
    // The alert plan follows the saved choice, so it is told only once the save has worked.
    stored.change({ reminder }, () => {
      announceWeeklyReminder(accountKey, reminder);
      onResume?.();
    });
  };
  if (stored.failed) return <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />;
  return (
    <Card>
      <Stack gap="xs" accessible accessibilityLabel={current ? `Reminder: ${reminderLine(current)}, check the week${quiet ? `. ${QUIET_LINE}` : ''}` : 'No reminder set'}>
        <AppText variant="heading">Reminder</AppText>
        <AppText style={{ fontVariant: ['tabular-nums'] }}>{current ? `${reminderLine(current)}: check the week` : 'No reminder set'}</AppText>
        {current && quiet ? <AppText variant="caption" tone="muted">{QUIET_LINE}</AppText> : null}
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
      {stored.saveFailed ? <SaveFailedNote /> : null}
      {permissionNote ? <AppText variant="caption" tone="danger" accessibilityRole="alert">{permissionNote}</AppText> : null}
      <AppText variant="caption" tone="muted">{REMINDER_NOTE}</AppText>
    </Card>
  );
}
