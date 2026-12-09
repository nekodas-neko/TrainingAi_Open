import { GOAL_BOUNDS, type GoalBoundField } from '@trainingai/shared/validation/goal-bounds';
import { formatCount } from '@trainingai/shared/format/number';
import { WHOLE_GOAL_FIELDS } from './patch.ts';

/**
 * Why a number typed on a Coach dial cannot be set, or null when it can (#4405). The bounds are the
 * server's own table (`GOAL_BOUNDS`) and the whole-number rule its `WHOLE_GOAL_FIELDS`, so the card
 * refuses what the schema would, before anything is sent.
 */
export function dialProblem(field: string, value: number): string | null {
  const bound = GOAL_BOUNDS[field as GoalBoundField];
  if (!bound) return null;
  const whole = WHOLE_GOAL_FIELDS.has(field) || ('int' in bound && bound.int === true);
  const range = `${formatCount(bound.min)} to ${formatCount(bound.max)}`;
  const kind = whole ? 'a whole number' : 'a number';
  if (!Number.isFinite(value)) return `Enter ${kind} from ${range}.`;
  if (value < bound.min || value > bound.max || (whole && !Number.isInteger(value)))
    return `Use ${kind} from ${range}.`;
  return null;
}
