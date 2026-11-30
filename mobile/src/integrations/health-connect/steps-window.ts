import type { HealthConnectRecord } from '@trainingai/shared/validation/health-connect-import';

/**
 * Steps inside `[startMs, endMs]`: each Steps record counts for the share of its interval that falls
 * in the window, so a record spanning an edge is pro-rated. Null when no record touches the window,
 * never zero (absent is not none).
 */
export function stepsInWindow(
  records: readonly Pick<HealthConnectRecord, 'type' | 'start' | 'end' | 'value'>[],
  startMs: number,
  endMs: number,
): number | null {
  if (!(endMs > startMs)) return null;
  let total = 0;
  let touched = false;
  for (const row of records) {
    if (row.type !== 'Steps' || typeof row.value !== 'number' || !(row.value >= 0)) continue;
    const from = Date.parse(row.start);
    const to = Date.parse(row.end);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    if (to <= from) {
      // An instant record counts whole when it sits inside the window.
      if (from >= startMs && from <= endMs) {
        total += row.value;
        touched = true;
      }
      continue;
    }
    const overlap = Math.min(to, endMs) - Math.max(from, startMs);
    if (overlap <= 0) continue;
    total += (row.value * overlap) / (to - from);
    touched = true;
  }
  return touched ? Math.round(total) : null;
}
