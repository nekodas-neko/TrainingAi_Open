import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { AppButton, AppText, Card, Stack } from '../../../shared/ui';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { alertPermission, alertPermissionAskable } from '../../../integrations/notifications/platform';
import { reportError } from '../../../core/reporting/index.ts';
import { usePlatformIntegrations } from '../../platform/PlatformProvider';

/** Per phone, as the permission is. */
export const REST_ALERT_KEY = 'rest-alert-line.v1';

/**
 * Asks for alerts in words before Android's own prompt, in a running workout (#4363). It reads and
 * asks on its own time, so the workout never waits for it. Either button is the last time it shows.
 */
export function RestAlertLine() {
  const storage = useLocalStorage();
  const { enableAlerts } = usePlatformIntegrations();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    async function check() {
      const [answered, allowed, askable] = await Promise.all([
        storage.device().get(REST_ALERT_KEY),
        alertPermission(),
        alertPermissionAskable(),
      ]);
      if (current) setShow(!answered && !allowed && askable);
    }
    const read = () => void check().catch(reportError);
    read();
    // The permission can change in Settings while the app is away.
    const listener = AppState.addEventListener('change', (state) => state === 'active' && read());
    return () => {
      current = false;
      listener.remove();
    };
  }, [storage]);
  if (!show) return null;
  const answer = () => storage.device().set(REST_ALERT_KEY, 'answered').catch(reportError);
  return (
    <Card>
      <AppText variant="label">Allow alerts so your rest timer can sound with the phone locked</AppText>
      <Stack direction="row" gap="xs">
        <AppButton
          title="Not now"
          variant="surface"
          disabled={busy}
          style={{ flex: 1 }}
          onPress={() => {
            setShow(false);
            void answer();
          }}
        />
        <AppButton
          title="Allow"
          busy={busy}
          style={{ flex: 1 }}
          onPress={() => {
            setBusy(true);
            // A refusal in Android's prompt is an answer too.
            void enableAlerts()
              .catch(() => undefined)
              .then(answer)
              .finally(() => setShow(false));
          }}
        />
      </Stack>
    </Card>
  );
}
