/**
 * What the program delete confirmation says. It states what `deleteProgram` really does
 * (lib/data/postgres/slices/programs.ts, #4145): the program is tombstoned (`deleted_at`) and leaves
 * every list, so it, its sessions and exercises, its schedule and the phase set made for it are gone
 * from the app. Nothing is erased on the server yet, but the only way back is the Undo shown for a few
 * seconds after the delete, and nothing in the app brings it back after that. A logged workout is not
 * touched: its link to the program session is kept.
 */
export function deleteProgramMessage(): string {
  return 'This removes the program, its sessions and exercises, its schedule, and the phase set made for it. Undo is offered for a few seconds right after; once it closes, the program cannot be brought back from the app. Workouts you have already logged stay in your history.';
}

/** The other two kinds keep their old line; only the program's cascade has been checked. */
export function deleteItemMessage(): string {
  return 'This removes the selected item from your account.';
}

/** The Program screen's injuries row: how many are active, and where they are managed. */
export function injuriesSubtitle(active: number | undefined): string {
  const where = 'Add or update them in Health › Body';
  if (active === undefined) return where;
  return `${active === 0 ? 'No active injuries' : active === 1 ? '1 active injury' : `${active} active injuries`} · ${where}`;
}

/** The Delete button's spoken name: it starts with the visible "Delete program" so a voice command matches it. */
export const DELETE_PROGRAM_TITLE = 'Delete program';
export function deleteProgramLabel(programName: string): string {
  return `${DELETE_PROGRAM_TITLE} ${programName}`;
}

/** The Injuries row's spoken name: the visible title and subtitle, in reading order. */
export const INJURIES_ROW_TITLE = 'Injuries';
export function injuriesRowLabel(active: number | undefined): string {
  return `${INJURIES_ROW_TITLE}, ${injuriesSubtitle(active)}`;
}
