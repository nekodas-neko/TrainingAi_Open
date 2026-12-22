import { AppButton } from './AppButton';
import { LoadingIndicator } from './LoadingIndicator';
import { Notice } from './Notice';
import { Stack } from './Stack';

// The status of a load or save, drawn in a page body. StatusIndicator is for a header: it keeps a
// fixed box so the bar never moves. In a body that box is a blank 48 dp hole while idle and it hides
// an error behind a press, so a body draws nothing when idle and states an error as a Notice.
export function BodyStatus({
  label,
  busy = false,
  error,
  onRetry,
  actionLabel = 'Retry',
}: {
  label: string;
  busy?: boolean;
  error?: string | null;
  onRetry?: () => void;
  actionLabel?: string;
}) {
  if (error) {
    return (
      <Stack>
        <Notice title={`${label} unavailable`} message={error} error />
        {onRetry && <AppButton title={actionLabel} variant="secondary" onPress={onRetry} />}
      </Stack>
    );
  }
  if (busy) return <LoadingIndicator accessibilityLabel={`Loading ${label}`} />;
  return null;
}
