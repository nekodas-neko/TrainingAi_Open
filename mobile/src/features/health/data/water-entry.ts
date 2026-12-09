import { parseDecimalInput } from '../../../shared/decimal-input';
import { formatCount, formatWaterMl } from '@trainingai/shared/format/number';
import {
  validWaterMlDeltaOrNull,
  WATER_ML_DELTA_MAX,
} from '@trainingai/shared/validation/body-metrics';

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

/** The line the water sheet shows: the total the Water tile shows, in the same words (#4361). */
export function waterTodayLine(totalMl: number | null | undefined): string {
  return `Today so far: ${totalMl ? formatWaterMl(totalMl) : 'none yet'}`;
}

/** The Water tile's caption: the total, or "Not logged" rather than a dash that reads as a minus (#4361). */
export function waterTileCaption(totalMl: number | null | undefined): string {
  return totalMl ? formatWaterMl(totalMl) : 'Not logged';
}
