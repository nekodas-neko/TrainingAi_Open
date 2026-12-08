import type { SavedProgram } from '../workouts/data/models';

type Save = (program: SavedProgram) => Promise<void>;

/**
 * Making a program active (#4346) as an undoable action: the revert puts the previously active
 * program back (saving it active turns the new one off), or turns the new one off if none was.
 */
export function activateProgramAction(
  programs: readonly SavedProgram[],
  program: SavedProgram,
  save: Save,
) {
  const previous = programs.find((item) => item.isActive && item.id !== program.id) ?? null;
  return {
    key: `program-activate:${program.id}`,
    label: `${program.name} is now active`,
    apply: () => save({ ...program, isActive: true }),
    revert: () =>
      previous ? save({ ...previous, isActive: true }) : save({ ...program, isActive: false }),
  };
}
