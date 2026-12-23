import { useEffect, useState } from 'react';
import { AccessibilityInfo, Share } from 'react-native';
import { AppText, IconButton, Stack, StatusIndicator } from '../../../shared/ui';
import { friendCodeShareText } from '../friend-code-share';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
/** `spread` puts the code at the left and Copy and Share at the right, as in Manage Friends. */
export function FriendCode({ code, spread = false }: { code: string | null | undefined; spread?: boolean }) {
  const share = useWorkoutAction(),
    copy = useWorkoutAction();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const error = share.error ?? copy.error;
  return (
    <Stack direction="row" align="center" justify={spread ? undefined : 'center'} gap="xs">
      <AppText
        selectable
        mono
        variant="caption"
        tone={spread ? undefined : 'muted'}
        style={spread ? { flex: 1 } : undefined}
        accessibilityLabel={`Your friend code: ${code ?? 'unavailable'}`}
        accessibilityHint="Touch and hold to copy your friend code"
      >
        {code ?? '—'}
      </AppText>
      {error ? (
        <StatusIndicator
          label="Friend code"
          error={error}
          onRetry={() => {
            share.clear();
            copy.clear();
          }}
          actionLabel="Dismiss"
        />
      ) : (
        <>
          <IconButton
            icon={copied ? 'check' : 'copy'}
            label="Copy friend code"
            disabled={!code}
            onPress={() =>
              void copy.run(async () => {
                if (!code) return;
                // Loaded on tap: a static import would require the native module at app launch.
                const Clipboard = await import('expo-clipboard');
                await Clipboard.setStringAsync(code);
                setCopied(true);
                AccessibilityInfo.announceForAccessibility('Friend code copied');
              })
            }
          />
          <IconButton
            icon="share"
            label="Share friend code"
            disabled={!code}
            busy={share.busy}
            onPress={() =>
              void share.run(async () => {
                if (code) await Share.share({ message: friendCodeShareText(code) });
              })
            }
          />
        </>
      )}
    </Stack>
  );
}
