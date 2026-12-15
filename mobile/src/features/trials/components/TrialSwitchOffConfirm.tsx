import { ConfirmationCard, Sheet } from '../../../shared/ui';
import { switchOffConfirm } from '../data/trial-switch';

/** The sheet in front of switching a Trial off when that deletes something typed. Nothing is shown with no Trial pending. */
export function TrialSwitchOffConfirm({
  name,
  onConfirm,
  onCancel,
}: {
  name: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const copy = name ? switchOffConfirm(name) : null;
  return (
    <Sheet visible={name !== null} title={name ?? 'Trial'} onClose={onCancel}>
      {copy && (
        <ConfirmationCard
          title={copy.title}
          message={copy.message}
          confirmLabel={copy.confirm}
          cancelLabel={copy.cancel}
          danger
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      )}
    </Sheet>
  );
}
