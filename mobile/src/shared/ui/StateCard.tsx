import { AppButton } from './AppButton';
import { AppText } from './AppText';
import { Card } from './Card';
import { LoadingIndicator } from './LoadingIndicator';

export function StateCard({
  title,
  message,
  loading = false,
  error = false,
  action,
  actionLabel,
  onAction,
  secondaryAction,
  onSecondaryAction,
}: {
  title: string;
  message: string;
  loading?: boolean;
  error?: boolean;
  action?: string;
  /** What a screen reader says for the action button when the visible word alone would not say whose it is. */
  actionLabel?: string;
  onAction?: () => void;
  /** A second, quieter choice under the first. */
  secondaryAction?: string;
  onSecondaryAction?: () => void;
}) {
  return (
    <Card
      tone={error ? 'heart' : 'neutral'}
      accessibilityRole={error ? 'alert' : undefined}
      accessibilityLiveRegion={error ? 'polite' : undefined}
    >
      {loading && <LoadingIndicator accessibilityLabel={title} />}
      <AppText variant="heading">{title}</AppText>
      <AppText tone="muted">{message}</AppText>
      {action && <AppButton title={action} accessibilityLabel={actionLabel} onPress={onAction} busy={loading} />}
      {secondaryAction && <AppButton title={secondaryAction} variant="surface" onPress={onSecondaryAction} />}
    </Card>
  );
}
