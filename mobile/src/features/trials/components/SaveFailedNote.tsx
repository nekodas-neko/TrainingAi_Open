import { AppText } from '../../../shared/ui';
import { SAVE_FAILED_NOTE } from '../data/trial-state';

/**
 * The one "could not save" note of the Trials (#4825). Five wordings in three severities said this before; a failed
 * write to this phone is one thing, so it reads one way: a danger caption, announced as an alert.
 */
export function SaveFailedNote() {
  return (
    <AppText variant="caption" tone="danger" accessibilityRole="alert">
      {SAVE_FAILED_NOTE}
    </AppText>
  );
}
