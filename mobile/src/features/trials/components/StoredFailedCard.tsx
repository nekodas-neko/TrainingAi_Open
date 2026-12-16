import { StateCard } from '../../../shared/ui';
import { STORED_FAILED_MESSAGE, STORED_FAILED_TITLE } from '../data/stored-read';

/**
 * What a Trial shows when what the person saved on this phone could not be read (#4824). It is not "nothing
 * saved": the values are still there, and nothing is written until a read succeeds.
 */
export function StoredFailedCard({ onRetry }: { onRetry: () => void }) {
  return <StateCard error title={STORED_FAILED_TITLE} message={STORED_FAILED_MESSAGE} action="Retry" onAction={onRetry} />;
}
