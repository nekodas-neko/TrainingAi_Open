import { Stack, StateCard } from '../../../shared/ui';
import { STORED_DAMAGED_MESSAGE, STORED_FAILED_MESSAGE, STORED_FAILED_TITLE } from '../data/stored-read';
import { StartAgain } from './StartAgain';

/**
 * What a Trial shows when what the person saved on this phone could not be read (#4824). It is not "nothing
 * saved": the values are still there, and nothing is written until a read succeeds. When the value is there but
 * damaged (#4828) the card says so and offers `onStartAgain`, behind a confirm; without it, only Retry. `what`
 * names the value in the title, for a screen that can show two of these at once (#5083).
 */
export function StoredFailedCard({ onRetry, onStartAgain, what }: { onRetry: () => void; onStartAgain?: () => void; what?: string }) {
  return (
    <Stack gap="md">
      <StateCard
        error
        title={what ? `Couldn’t read ${what}` : STORED_FAILED_TITLE}
        message={onStartAgain ? STORED_DAMAGED_MESSAGE : STORED_FAILED_MESSAGE}
        action="Retry"
        onAction={onRetry}
      />
      {onStartAgain ? <StartAgain onConfirm={onStartAgain} what={what} /> : null}
    </Stack>
  );
}
