import { StateCard } from '../../../shared/ui';

/** What a trial's screen shows if it is opened while off: nothing of the trial, and no request. */
export function TrialOff() {
  return (
    <StateCard
      title="This trial is off"
      message="Turn it on from More → Trials to see it."
    />
  );
}
