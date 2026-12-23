import { memo, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { AppButton, AppText, Card, Stack } from '../../../shared/ui';
import { useAccountContext } from '../../account/AccountProvider';
import { useActivitySelector } from '../../activities/data/ActivityProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutJournal } from '../../workouts/logging/WorkoutJournalProvider';
import { writeProfile } from '../../settings/data/write-profile';
import { deviceTimezone } from '../../../shared/device-timezone.ts';
import { failureNotice, reportError } from '../../../core/reporting/index.ts';
import { useHome } from '../data/HomeProvider';
import { KEEP_PREFIX, keepKey, timezoneQuestion } from '../data/timezone-question';

/**
 * Asked once per trip when the phone's clock and the profile's differ (#4363). Nothing changes
 * unless a button is pressed, and nothing is asked during a workout.
 */
function TimezoneCardImpl() {
  const account = useAccountContext();
  const resources = useWorkoutResources();
  const home = useHome((state) => ({ store: state.store, ready: state.ready, markers: state.markers }));
  const journal = useWorkoutJournal();
  const activity = useActivitySelector((state) => state.session);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Saved, but the profile held here may not have caught up yet.
  const [switched, setSwitched] = useState<{ from: string; to: string } | null>(null);
  // The phone can change zone while the app is away.
  const [, setResumed] = useState(0);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') setResumed((count) => count + 1);
    });
    return () => listener.remove();
  }, []);
  const phoneZone = deviceTimezone();
  const profileZone = account.state.profile?.timezone;
  const ask = timezoneQuestion(profileZone, phoneZone, Date.now());
  if (switched && profileZone === switched.to) setSwitched(null);
  const saved = switched?.from === profileZone && switched?.to === phoneZone;
  const training =
    journal.data.workouts.some((workout) => workout.status === 'active') || activity?.mode === 'active';
  // The markers are read before asking, so a zone already kept never flashes the card.
  if (!ask || saved || training || !home.ready || !home.store || !resources || home.markers[keepKey(phoneZone)]) {
    return null;
  }
  const { store } = home;
  async function answer(work: () => Promise<unknown>, problem: string) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(failureNotice(problem, failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card tone="checkin">
      <AppText variant="heading">{ask.title}</AppText>
      <AppText tone="muted">{ask.message}</AppText>
      {error && (
        <AppText accessibilityRole="alert" tone="muted">
          {error}
        </AppText>
      )}
      <Stack direction="row" gap="xs">
        <AppButton
          title={`Keep ${ask.profile}`}
          variant="surface"
          disabled={busy}
          style={{ flex: 1 }}
          onPress={() => void answer(() => store.mark(keepKey(phoneZone)), 'Could not save your answer. Try again.')}
        />
        <AppButton
          title="Switch"
          busy={busy}
          style={{ flex: 1 }}
          onPress={() =>
            void answer(async () => {
              await writeProfile(resources!, { timezone: phoneZone });
              setSwitched({ from: profileZone!, to: phoneZone });
              // The zone has changed: what follows is housekeeping, and the next account check
              // (on resume, or from the Account screen) reads it if this one does not.
              await store.markOnly(KEEP_PREFIX, KEEP_PREFIX, false).catch(reportError);
              await account.retry()?.catch(reportError);
            }, 'Could not switch your timezone. Check the connection and try again.')
          }
        />
      </Stack>
    </Card>
  );
}
export const TimezoneCard = memo(TimezoneCardImpl);
