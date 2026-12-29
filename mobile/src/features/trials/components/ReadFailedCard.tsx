import { failureLine } from '../../../core/sync/clock';
import { StateCard } from '../../../shared/ui';

/** The line under a failed-read title when the screen has nothing more specific to say. */
export const READ_FAILED_MESSAGE = 'Check your connection and try again.';

/**
 * What a Trial shows when its data could not be loaded (#4824): the title names what is missing, the shared
 * message says what to do, and one Retry button re-reads it. `actionLabel` names what is retried for TalkBack
 * when a screen has more than one Retry (#4825). `failure` is the failed reads' errors (#5303): a wrong phone date
 * takes the message's place. `null` when only the phone's own storage can fail here.
 */
export function ReadFailedCard({
  title,
  message = READ_FAILED_MESSAGE,
  failure,
  action = 'Retry',
  actionLabel,
  loading,
  onRetry,
}: {
  title: string;
  message?: string;
  failure: unknown;
  action?: string;
  actionLabel?: string;
  loading?: boolean;
  onRetry: () => void;
}) {
  return <StateCard error title={title} message={failureLine(failure, message)} action={action} actionLabel={actionLabel} loading={loading} onAction={onRetry} />;
}
