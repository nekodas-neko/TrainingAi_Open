import { Card } from './Card';
import { AppText } from './AppText';

export function Notice({
  title,
  message,
  error = false,
}: {
  title: string;
  message: string;
  error?: boolean;
}) {
  return (
    <Card
      accessibilityRole={error ? 'alert' : undefined}
      accessibilityLiveRegion={error ? 'polite' : undefined}
      tone={error ? 'heart' : 'neutral'}
    >
      {/* The card is the live region; the red title inside it must not say it twice. */}
      <AppText variant="label" tone={error ? 'danger' : 'text'} accessibilityLiveRegion="none">
        {title}
      </AppText>
      <AppText variant="caption" tone="muted">
        {message}
      </AppText>
    </Card>
  );
}
