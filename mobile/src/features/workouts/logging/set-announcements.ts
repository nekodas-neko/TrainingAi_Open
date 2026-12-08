/** Said after a set's save resolves: the set, and the rest that follows it. */
export function setLoggedAnnouncement(setNumber: number, restSeconds: number): string {
  const rest = Math.max(0, Math.round(restSeconds));
  return rest > 0
    ? `Set ${setNumber} logged. Rest ${rest} ${rest === 1 ? 'second' : 'seconds'}`
    : `Set ${setNumber} logged`;
}

/** Said when the save did not go through, so a failure is not mistaken for a logged set. */
export function setNotLoggedAnnouncement(setNumber: number): string {
  return `Set ${setNumber} was not saved. Try again`;
}

/**
 * The spoken name of the rest ring while it is the focused control. It carries no countdown: a
 * label that changes every second is re-read or ignored; the sighted ring shows the seconds.
 */
export function restRingLabel(overtime: boolean): string {
  return overtime ? 'Rest complete, tap to start' : 'Resting, tap to skip';
}
