import { StateCard } from '../../../shared/ui';
import { useOpenTrials } from './OpenTrials';

/**
 * What a trial's screen shows if it is opened while off: nothing of the trial, and no request. The way to
 * switch it on is a button to the hub, not a line to remember (#4768).
 */
export function TrialOff() {
  const openTrials = useOpenTrials();
  return (
    <StateCard
      title="This trial is off"
      message="Turn it on from More → Trials to see it."
      action={openTrials ? 'Open Trials' : undefined}
      onAction={openTrials ?? undefined}
    />
  );
}
