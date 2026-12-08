import { Skeleton } from '../../../shared/ui';

/** Holds `height` where a card's rows will land while its read is pending; nothing otherwise. */
export function WaitingBlock({ waiting, height }: { waiting: boolean; height: number }) {
  return waiting ? <Skeleton accessibilityLabel="Loading" style={{ height }} /> : null;
}
