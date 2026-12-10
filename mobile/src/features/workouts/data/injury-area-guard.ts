import {
  conflictingActiveInjury,
  injuryAreaKey,
  injuryAreaTakenMessage,
} from '@trainingai/shared/injury-area';

type Injury = { id: string; muscleName: string; resolvedDate?: string | null; deletedAt?: string | null };

/**
 * #4453: the phone refuses, before its local write, a save that would give the person a second active injury
 * for one area (the sync push keeps whatever the phone uploads, so this is where the rule holds). A save is
 * checked when it logs a new injury, moves an injury to another area (by the shared key: case and spacing
 * alone do not count), or saves a recovered injury, which makes it active again. An edit of an active injury
 * that keeps its area is never refused, so a person with two older rows can still change either.
 * The sentence is the one the server's 409 uses. The editor asks `secondActiveInjuryMessage` before it
 * starts the save and shows the sentence as text above its button; `refuseSecondActiveInjury` throws the
 * same sentence for any caller that reaches the write without asking.
 */
export function secondActiveInjuryMessage(
  injuries: readonly Injury[],
  edit: { id: string; muscleName: string; current?: Injury },
): string | null {
  const { current } = edit;
  const staysPut =
    current !== undefined &&
    !current.resolvedDate &&
    injuryAreaKey(current.muscleName) === injuryAreaKey(edit.muscleName);
  if (staysPut) return null;
  const other = conflictingActiveInjury(injuries, edit.muscleName, edit.id);
  return other ? injuryAreaTakenMessage(other.muscleName) : null;
}

export function refuseSecondActiveInjury(
  injuries: readonly Injury[],
  edit: { id: string; muscleName: string; current?: Injury },
): void {
  const taken = secondActiveInjuryMessage(injuries, edit);
  if (taken) throw new Error(taken);
}
