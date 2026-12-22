import { PLATE_SETS, plateLoad, platesLine } from '@trainingai/shared/workout/plate-loading';
import { MAX_ENTERED } from '../../trials/data/plates-trial';
import { displayLoad } from './preferences';

/**
 * The plate line under a barbell lift's load, in the unit the lift is logged in. Stored loads are
 * kilograms; the plate maths is the Plate loader Trial's (`plateLoad`), on the unit's default bar
 * because the app keeps no bar of its own. Null below the empty bar, and above the Plate loader's own limit
 * (`MAX_ENTERED`, in the display unit), where it prints no plates at all.
 */
export function platesCaption(kg: number, unit: 'kg' | 'lb'): string | null {
  const shown = Number(displayLoad(kg, unit));
  if (!Number.isFinite(shown) || shown > MAX_ENTERED) return null;
  const load = plateLoad(shown, unit, PLATE_SETS[unit].bars[0]);
  if (!load) return null;
  const line = load.perSide.length ? `${platesLine(load, unit)} per side` : 'Empty bar';
  if (load.exact) return line;
  const closest = Math.round(load.achieved * 100) / 100;
  return `${line} · cannot be made exactly, closest is ${closest} ${unit}`;
}
