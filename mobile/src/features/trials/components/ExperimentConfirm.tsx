import { ConfirmationCard, Sheet } from '../../../shared/ui';
import { experimentConfirm, type ExperimentAction } from '../data/experiment';

/** The sheet in front of End, Clear and Restart, the same one Training others uses. Nothing is shown with no action. */
export function ExperimentConfirm({
  action,
  onConfirm,
  onCancel,
}: {
  action: ExperimentAction | null;
  onConfirm: (action: ExperimentAction) => void;
  onCancel: () => void;
}) {
  const copy = action ? experimentConfirm(action) : null;
  return (
    <Sheet visible={action !== null} title="What affects my mornings" onClose={onCancel}>
      {action && copy && (
        <ConfirmationCard
          title={copy.title}
          message={copy.message}
          confirmLabel={copy.confirm}
          cancelLabel="Keep it"
          danger
          onConfirm={() => onConfirm(action)}
          onCancel={onCancel}
        />
      )}
    </Sheet>
  );
}
