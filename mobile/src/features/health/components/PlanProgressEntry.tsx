import { FeatureRow } from '../../../shared/ui';
import { timelineView } from '../data/plan-progress-view';
import { usePlanProgress } from '../data/usePlanProgress';

/** Health → Body: the way into Plan progress. It reads the screen's own key, so the screen opens already painted. Nothing is drawn for a person with no AI program. */
export function PlanProgressEntry({ onOpen }: { onOpen: () => void }) {
  const { progress } = usePlanProgress({ next: true });
  if (!progress) return null;
  return (
    <FeatureRow
      title="Plan progress"
      subtitle={timelineView(progress.timeline).heading}
      onPress={onOpen}
    />
  );
}
