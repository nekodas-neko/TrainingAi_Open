import { useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '../../core/storage/StorageProvider';
import { useAccountContext } from '../account/AccountProvider';
import { heldTrialState, readTrialStateOrNull, subscribeTrialState, trialsAccountKey, type TrialState } from '../trials/data/trial-state';
import { readWeeklyReminder, subscribeWeeklyReminder, type WeeklyReminder } from '../trials/data/weekly-reminder';
import { resolveWeeklyCheck, type WeeklyCheck } from './data/weekly-check';

/** Whether the reminder's Trial may sound it; undefined while the switches are unread. */
function weeklyOn(state: TrialState): boolean;
function weeklyOn(state: TrialState | null): boolean | undefined;
function weeklyOn(state: TrialState | null) {
  const record = state?.['targets-and-streaks'];
  return record && record.on && !record.quiet;
}

/**
 * What the alert plan needs of the Weekly targets and streaks Trial: its reminder, but only while the Trial is on. Off, signed
 * out or with no reminder it is null, which takes the notification out of the plan and so away. Undefined means
 * the switch or the reminder is still being read: the notification is left as it is, not cancelled. It follows the hub's
 * switch and the screen's reminder as they change, and never waits on a screen being open.
 */
export function useWeeklyCheck(): WeeklyCheck | null | undefined {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(() => (connection ? storage.account(connection.origin, connection.userId) : null), [storage, connection]);
  const [on, setOn] = useState<{ key: string | null; on: boolean | undefined }>({ key: accountKey, on: weeklyOn(heldTrialState(accountKey)) });
  const [reminder, setReminder] = useState<{ key: string | null; value: WeeklyReminder | null | undefined }>({ key: accountKey, value: undefined });
  useEffect(() => {
    let live = true;
    if (scoped) {
      void readTrialStateOrNull(scoped).then((state) => live && state && setOn({ key: accountKey, on: weeklyOn(state) }));
      // A failed read leaves the reminder unknown (undefined), which leaves the planned notification as it is.
      void readWeeklyReminder(scoped).then(
        (value) => live && setReminder({ key: accountKey, value }),
        () => undefined,
      );
    }
    const stopState = subscribeTrialState(accountKey, (state) => setOn({ key: accountKey, on: weeklyOn(state) }));
    const stopReminder = subscribeWeeklyReminder(accountKey, (value) => setReminder({ key: accountKey, value }));
    return () => {
      live = false;
      stopState();
      stopReminder();
    };
  }, [scoped, accountKey]);
  // A value read for another account is never used for this one; undefined means a read has not landed yet.
  return resolveWeeklyCheck(accountKey, on, reminder);
}
