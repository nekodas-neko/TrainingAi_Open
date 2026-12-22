import { ChartOutputSchema } from './widgets';

/** What a Coach chart part is drawn as. #4406: the server checks a chart's numbers and marks the
 *  result it sends back (`checked`); the phone draws a chart with a source line only when the mark
 *  is there. */
export type ChartView =
  | { mode: 'checked'; caption: string }
  /** A chart with no mark: an old saved conversation, or an older server. Drawn, captioned plainly. */
  | { mode: 'legacy'; caption: string }
  /** Streamed in, the server has not answered yet: draw nothing until it does. */
  | { mode: 'pending' }
  | { mode: 'hidden' };

export const LEGACY_CHART_CAPTION = 'Drawn by Coach';
/** How long a live chart may wait for the server's answer before it is treated as an older server's. */
export const CHART_MARK_GRACE_MS = 4000;

export function chartView(
  part: { state?: string; output?: unknown },
  live: boolean,
  graceOver: boolean,
): ChartView {
  if (part.state === 'output-available') {
    const mark = ChartOutputSchema.safeParse(part.output);
    if (mark.success)
      return {
        mode: 'checked',
        caption: mark.data.unit ? `${mark.data.source} · ${mark.data.unit}` : mark.data.source,
      };
    return { mode: 'legacy', caption: LEGACY_CHART_CAPTION };
  }
  if (part.state === 'input-available') {
    // A server that checks charts answers within moments; one that does not waits for the phone's
    // own "shown", so after the grace the chart is drawn as an unmarked one and answers itself.
    if (live && !graceOver) return { mode: 'pending' };
    return { mode: 'legacy', caption: LEGACY_CHART_CAPTION };
  }
  // A chart the server refused (output-error), or still streaming its input.
  return { mode: 'hidden' };
}
