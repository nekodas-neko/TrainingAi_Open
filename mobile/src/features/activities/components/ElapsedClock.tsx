import { useEffect, useState } from 'react';
import { AppText } from '../../../shared/ui';
import { formatDuration } from '../../../shared/hooks/useClock';
import { elapsedMs, type ActivitySession } from '../data/ActivityStore';

/**
 * The big elapsed time of a free activity under way. The 500 ms tick lives here, so it re-renders
 * this one line and not the screen around it (#4341). Same cadence as the screen had: it refreshes
 * when the pause state changes and stops ticking while paused.
 */
export function ElapsedClock({
  session,
}: {
  session: Pick<ActivitySession, 'startMs' | 'endMs' | 'pauseStartMs' | 'pausedMs'>;
}) {
  const [now, setNow] = useState(Date.now);
  const paused = session.pauseStartMs !== null;
  useEffect(() => {
    setNow(Date.now());
    if (paused) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [paused]);
  const clock = formatDuration(Math.floor(elapsedMs(session as ActivitySession, now) / 1000));
  return (
    <AppText variant="score" accessibilityLabel={`Elapsed time ${clock}`}>
      {clock}
    </AppText>
  );
}
