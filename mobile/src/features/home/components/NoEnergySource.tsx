import { AppButton, AppText, Card, Icon, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { deviceHealthName } from '../../../integrations/device-health/platform';

/** What stands where Energy would for someone with nothing to work it out from (#4363). One card
 *  at every Energy size. */
export function NoEnergySource({ openDevices, openData }: { openDevices: () => void; openData: () => void }) {
  const { theme } = useTheme();
  return (
    <Card>
      <Stack direction="row" align="center" gap="xs">
        <Icon name="power" size={theme.sizes.iconCompact} color={theme.colors.brand} />
        <AppText variant="eyebrow" style={{ color: theme.colors.brand }}>
          Energy
        </AppText>
      </Stack>
      <AppText variant="heading">Connect a ring or watch to see Energy</AppText>
      <AppText tone="muted">Energy is worked out from heart rate and sleep. Nothing is connected yet.</AppText>
      <Stack direction="row" gap="xs">
        <AppButton title="Devices" variant="surface" style={{ flex: 1 }} onPress={openDevices} />
        <AppButton title={deviceHealthName} variant="surface" style={{ flex: 1 }} onPress={openData} />
      </Stack>
    </Card>
  );
}
