import { deviceHealthName } from '../../../integrations/device-health/platform';
import { AppButton, AppText, Card } from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { loadIsEmpty } from '../data/body-view';
import { loadSpec } from '../data/models';

/** One card where Heart & recovery would otherwise be several empty ones (#4417). */
export function NoHeartSourceCard({ onDevices }: { onDevices: () => void }) {
  // Training load comes from logged workouts, not a device; its own card is hidden while empty.
  const load = useWorkoutResource(loadSpec);
  return (
    <Card>
      <AppText variant="cardTitle">Heart rate and time in zones</AppText>
      <AppText variant="caption" tone="muted">
        {`These fill in once a ring or chest strap is connected, or a watch shares heart rate through ${deviceHealthName}.`}
      </AppText>
      {loadIsEmpty(load.data) && (
        <AppText variant="caption" tone="muted">
          Training load fills in as you log workouts.
        </AppText>
      )}
      <AppButton title="Connected devices" variant="secondary" onPress={onDevices} />
    </Card>
  );
}
