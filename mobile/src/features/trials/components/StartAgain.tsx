import { useState } from 'react';
import { AppButton, ConfirmationCard, Sheet } from '../../../shared/ui';
import { START_AGAIN_MESSAGE, START_AGAIN_TITLE } from '../data/stored-read';

/**
 * The one way out of a saved value that is damaged (#4828): a button, then a confirm. It clears that value only;
 * a copy of it stays on the phone. `what` names the value for TalkBack where a screen has more than one.
 */
export function StartAgain({ onConfirm, what }: { onConfirm: () => void; what?: string }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <AppButton title="Start again" accessibilityLabel={what ? `Start again: ${what}` : undefined} variant="surface" onPress={() => setAsking(true)} />
      <Sheet visible={asking} title={START_AGAIN_TITLE} onClose={() => setAsking(false)}>
        {asking && (
          <ConfirmationCard
            message={START_AGAIN_MESSAGE}
            confirmLabel="Start again"
            cancelLabel="Keep it"
            danger
            onConfirm={() => {
              setAsking(false);
              onConfirm();
            }}
            onCancel={() => setAsking(false)}
          />
        )}
      </Sheet>
    </>
  );
}
