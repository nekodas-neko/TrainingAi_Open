import { useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '../../core/storage/StorageProvider';
import { useAccountContext } from '../account/AccountProvider';
import { heldTrialState, readTrialState, subscribeTrialState, trialsAccountKey } from '../trials/data/trial-state';
import { readWeeklyReminder, subscribeWeeklyReminder, type WeeklyReminder } from '../trials/data/weekly-reminder';
import { activeWeeklyCheck, type WeeklyCheck } from './data/weekly-check';

/**
 * What the alert plan needs of the Weekly targets Trial: its reminder, but only while the Trial is on. Off, signed
 * out or with no reminder it is null, which takes the notification out of the plan and so away. It follows the hub's
 * switch and the screen's reminder as they change, and never waits on a screen being open.
 */
export function useWeeklyCheck(): WeeklyCheck | null {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(() => (connection ? storage.account(connection.origin, connection.userId) : null), [storage, connection]);
  const [on, setOn] = useState<{ key: string | null; on: boolean }>({ key: accountKey, on: heldTrialState(accountKey)?.['weekly-targets'].on ?? false });
  const [reminder, setReminder] = useState<{ key: string | null; value: WeeklyReminder | null }>({ key: accountKey, value: null });
  useEffect(() => {
    let live = true;
    if (scoped) {
      void readTrialState(scoped).then((state) => live && setOn({ key: accountKey, on: state['weekly-targets'].on }));
      void readWeeklyReminder(scoped).then((value) => live && setReminder({ key: accountKey, value }));
    }
    const stopState = subscribeTrialState(accountKey, (state) => setOn({ key: accountKey, on: state['weekly-targets'].on }));
    const stopReminder = subscribeWeeklyReminder(accountKey, (value) => setReminder({ key: accountKey, value }));
    return () => {
      live = false;
      stopState();
      stopReminder();
    };
  }, [scoped, accountKey]);
  // A value read for another account is never used for this one.
  return accountKey && on.key === accountKey && reminder.key === accountKey ? activeWeeklyCheck(on.on, reminder.value) : null;
}
