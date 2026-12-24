import { deviceHealthName } from '../../../integrations/device-health/platform';
import { AppButton, AppText, Card } from '../../../shared/ui';

/** One card where Heart & recovery would otherwise be several empty ones (#4417). */
export function NoHeartSourceCard({ onDevices }: { onDevices: () => void }) {
  return (
    <Card>
      <AppText variant="cardTitle">Heart rate, zones and training load</AppText>
      <AppText variant="caption" tone="muted">
        {`These fill in once a ring or chest strap is connected, or a watch shares heart rate through ${deviceHealthName}.`}
      </AppText>
      <AppButton title="Connected devices" variant="secondary" onPress={onDevices} />
    </Card>
  );
}
