import { useState } from 'react';
import { AppButton, AppText, Sheet } from '../../../shared/ui';
import { useHome } from '../data/HomeProvider';
import { useHealthClock } from '../../health/data/HealthDataProvider';

/**
 * The home-screen widget's "Train instead" (#4623). A launch only opens this; today's rest-day
 * choice is written when the person taps here, so another app's launch intent cannot make it.
 * It asks on Home whatever card Home is showing (before today's check-in the rest-day card, and
 * its own button, are not there yet).
 */
export function TrainInsteadSheet({ onClose }: { onClose: () => void }) {
  const home = useHome();
  const { today } = useHealthClock();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const confirm = async () => {
    const store = home.store;
    if (!store || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      // A widget tap usually cold-starts the app; the store refuses writes until it is open.
      await store.initialize();
      await store.chooseRestDay(today, false);
      onClose();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible title="Train today instead?" onClose={onClose}>
      <AppText tone="muted">Today is planned as a rest day. Training instead shows your next session on Home.</AppText>
      {failed && <AppText tone="danger">Couldn’t switch today. Try again, or use Train instead on Home.</AppText>}
      <AppButton title="Train instead" disabled={busy || !home.store} onPress={() => void confirm()} />
      <AppButton title="Keep resting" variant="secondary" onPress={onClose} />
    </Sheet>
  );
}
