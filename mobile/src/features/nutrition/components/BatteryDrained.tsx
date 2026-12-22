import { AppText } from '../../../shared/ui/AppText';

/**
 * "down N" under Body Battery. The red tone makes AppText a polite live region, and this number
 * changes through the day, so it is opted out: TalkBack reads it when focused, not on every change.
 */
export function BatteryDrained({ drained }: { drained: number }) {
  return (
    <AppText variant="micro" tone="danger" accessibilityLiveRegion="none">
      down {Math.round(drained)}
    </AppText>
  );
}
