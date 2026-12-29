import type { ReactNode } from 'react';
import { Card, Skeleton } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { stillReading } from '../data/read-finished';
import { ReadFailedCard } from './ReadFailedCard';

export type PartRead = { data?: unknown; error?: string | null; loading?: boolean; refreshing?: boolean; refresh: () => void };

/**
 * One part of a joined Trial (#4612). It draws once its figures are there; until then a placeholder while a read it
 * needs is still going, and after that the failed card. The other parts of the screen are not touched by it.
 */
export function Part({
  reads,
  ready,
  title,
  actionLabel,
  children,
}: {
  reads: readonly PartRead[];
  ready: boolean;
  /** What could not be loaded, as the failed card's title. */
  title: string;
  actionLabel?: string;
  children: () => ReactNode;
}) {
  const { theme } = useTheme();
  if (ready) return <>{children()}</>;
  if (reads.some(stillReading))
    return (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  return (
    <ReadFailedCard
      title={title}
      failure={reads.map((read) => read.error)}
      actionLabel={actionLabel}
      loading={reads.some((read) => read.refreshing)}
      onRetry={() => reads.forEach((read) => read.refresh())}
    />
  );
}
