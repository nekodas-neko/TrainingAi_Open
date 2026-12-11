import { numberFromTyped } from '../../../shared/decimal-input';
export const TARGET_KEYS = ['calories', 'proteinG', 'carbsG', 'fatG', 'fiberG'] as const;
/**
 * The body Preview's targets editor sends. A number sets the target, a blank field is `null`
 * (clear it) and a key the draft does not hold is left out (leave it). Dropping blanks, as this
 * once did, made a target impossible to remove (#4317).
 */
export function targetsPayload(draft: Record<string, string>): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const key of TARGET_KEYS) {
    const value = draft[key];
    if (value === undefined) continue;
    out[key] = value.trim() ? numberFromTyped(value) : null;
  }
  return out;
}
