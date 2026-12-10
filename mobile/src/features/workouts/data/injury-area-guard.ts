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
 * Throws the sentence the server's 409 uses; the editor shows it under the form as it shows any failed save.
 */
export function refuseSecondActiveInjury(
  injuries: readonly Injury[],
  edit: { id: string; muscleName: string; current?: Injury },
): void {
  const { current } = edit;
  const staysPut =
    current !== undefined &&
    !current.resolvedDate &&
    injuryAreaKey(current.muscleName) === injuryAreaKey(edit.muscleName);
  if (staysPut) return;
  const other = conflictingActiveInjury(injuries, edit.muscleName, edit.id);
  if (other) throw new Error(injuryAreaTakenMessage(other.muscleName));
}
