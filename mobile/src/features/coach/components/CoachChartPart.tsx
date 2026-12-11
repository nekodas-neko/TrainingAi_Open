import { useEffect, useState } from 'react';
import type { WidgetResult } from '../data/widgets';
import { CHART_MARK_GRACE_MS, chartView } from '../data/chart-view';
import { CoachWidget, type Destination } from './CoachWidget';

/** A `renderChart` part of a message. Draws it only as the server's check allows (see `chartView`). */
export function ChartPart({
  part,
  live,
  onResult,
  onNavigate,
}: {
  part: { state?: string; input?: unknown; output?: unknown };
  live: boolean;
  onResult: (result: WidgetResult) => void;
  onNavigate: (destination: Destination) => void;
}) {
  const [graceOver, setGraceOver] = useState(false);
  const waiting = live && part.state === 'input-available';
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setGraceOver(true), CHART_MARK_GRACE_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const view = chartView(part, live, graceOver);
  if (view.mode === 'pending' || view.mode === 'hidden') return null;
  return (
    <CoachWidget
      input={part.input}
      caption={view.caption}
      // Only an unmarked chart on a live turn is answered by the phone; a checked one was answered
      // by the server.
      onResult={view.mode === 'legacy' && part.state === 'input-available' && live ? onResult : undefined}
      onReview={() => {}}
      onNavigate={onNavigate}
    />
  );
}
