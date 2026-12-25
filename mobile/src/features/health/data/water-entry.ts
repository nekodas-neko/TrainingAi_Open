import type { UndoAction } from '../../../shared/ui/undo/UndoStore';
import { parseDecimalInput } from '../../../shared/decimal-input';
import { formatCount, formatWaterMl } from '@trainingai/shared/format/number';
import {
  validWaterMlDeltaOrNull,
  WATER_ML_DELTA_MAX,
} from '@trainingai/shared/validation/body-metrics';
import { toAestDay } from '@trainingai/shared/date-utils';
import { overlayBody, type HealthState } from './HealthStore.ts';

/**
 * A typed water amount, judged the way the current app's Log button does: nothing to log until
 * there is a number, and an amount the server would quarantine is refused at the keyboard rather
 * than saved and lost. An empty field is an unfinished entry, not an error.
 */
export function waterEntry(raw: string): { ml: number | null; error: string | null } {
  if (raw.trim() === '') return { ml: null, error: null };
  const typed = parseDecimalInput(raw);
  if (typed === null) return { ml: null, error: 'Enter a number' };
  const ml = validWaterMlDeltaOrNull(typed);
  return ml === null || ml < 1
    ? { ml: null, error: `Enter a value between 1 and ${formatCount(WATER_ML_DELTA_MAX)} ml` }
    : { ml, error: null };
}

/**
 * The line the water sheet shows: today's total in the tile's words (#4361). Null, an unknown total,
 * draws no line; "none yet" is only for a known zero (#5179).
 */
export function waterTodayLine(totalMl: number | null): string | null {
  return totalMl === null ? null : `Today so far: ${totalMl ? formatWaterMl(totalMl) : 'none yet'}`;
}

/**
 * Today's water as this phone knows it, or null when it does not (#4146). A saved answer read today
 * settles it, "nothing" included; without one, only water logged on this phone and still waiting is
 * known.
 */
export function knownWaterMl(
  state: Pick<HealthState, 'body' | 'bodyAt' | 'operations' | 'denied'>,
  { today, timezone }: { today: string; timezone: string },
): number | null {
  if (state.denied) return null;
  const body = overlayBody(state.body, state.operations, today);
  const row = body?.today?.date === today ? body.today : body?.recent.find((r) => r.date === today);
  if (state.body) {
    if (row?.waterMl != null) return row.waterMl;
    if (state.bodyAt && toAestDay(new Date(state.bodyAt), timezone) === today) return 0;
  }
  const waiting = state.operations.reduce(
    (sum, op) =>
      op.date === today && 'waterMlDelta' in op.payload && typeof op.payload.waterMlDelta === 'number'
        ? sum + op.payload.waterMlDelta
        : sum,
    0,
  );
  return waiting > 0 ? waiting : null;
}

/** The water button's amount, never a dash that reads as a minus (#4361). Null draws no figure. */
export function waterTileCaption(totalMl: number | null): string | null {
  return totalMl === null ? null : formatWaterMl(totalMl);
}

/**
 * A water log that can be taken back (#4361). Applying queues `+ml`; undoing queues `-ml` through the
 * same store method, so there is one write path and the correction syncs like the log did. The amount
 * is made whole once, here, and both directions use that number: rounding `-250.5` and `250.5`
 * separately would log 251 and take off 250. Each action closes over its own amount, so with two quick
 * logs each undo reverses only the amount it was made for; the notice only ever offers the latest one.
 * The undo carries the id of the log it reverses, so a log the server never takes drags it aside too.
 */
export function waterLogAction(
  store: { addWater: (ml: number, date: string, id?: string, reverses?: string) => Promise<string> },
  ml: number,
  date: string,
  sequence: number,
): UndoAction {
  const whole = validWaterMlDeltaOrNull(ml);
  if (whole === null || whole < 1) {
    throw new Error(`Enter an amount between 1 and ${formatCount(WATER_ML_DELTA_MAX)} ml.`);
  }
  let logged: string | undefined;
  return {
    key: `water-log:${date}:${sequence}`,
    label: `Logged ${formatWaterMl(whole)} of water`,
    apply: async () => {
      logged = await store.addWater(whole, date);
    },
    revert: async () => {
      await store.addWater(-whole, date, undefined, logged);
    },
  };
}
