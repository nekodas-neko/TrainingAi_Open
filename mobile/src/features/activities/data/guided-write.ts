import { reportWrite } from '../../../shared/attempt-write';

// Typed distance, heart rate and notes in the guided activity save per keystroke. A refusal is
// shown, and the next write that stores clears it.
export function saveGuidedChange<P>(
  store: { update(patch: P): Promise<unknown> | unknown } | null | undefined,
  patch: P,
  show: (notice: string | null) => void,
): Promise<void> {
  return reportWrite(() => store?.update(patch), 'Could not save this change on this phone.', show);
}
