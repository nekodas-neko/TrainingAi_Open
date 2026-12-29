import { useEffect, useRef } from 'react';
import { formatDateDisplay, toAestDay } from '@trainingai/shared/date-utils';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { programSpec } from '../../workouts/data/models';
import { friendProgramsSpec, type FriendProgram } from './program-links';

/** "From Alex, 24 Dec". The name is the server's, which stops giving it once the permission has ended. */
export const fromFriendLine = (row: FriendProgram, timezone: string | undefined) =>
  `From ${row.sender.displayName ?? row.sender.name ?? 'a friend'}, ${formatDateDisplay(toAestDay(new Date(row.assignedAt), timezone), 'short')}`;

/**
 * By program id, the line under each program a friend sent. A sent program arrives from another account,
 * so one the saved list does not have yet has that list read again, once.
 */
export function useFriendProgramLines(
  programs: { data: { programs: readonly { id: string }[] } | null },
  resolve: ((id: string) => string) | undefined,
  timezone: string | null | undefined,
) {
  const received = useWorkoutResource(friendProgramsSpec);
  const resources = received.resources;
  const rows = received.data?.fromFriends ?? [];
  const lines = new Map<string, string>();
  for (const row of rows) {
    const line = fromFriendLine(row, timezone ?? undefined);
    lines.set(row.programId, line);
    if (resolve) lines.set(resolve(row.programId), line);
  }
  const held = programs.data ? new Set(programs.data.programs.map((program) => program.id)) : null;
  const missing = held ? rows.filter((row) => !held.has(row.programId) && !held.has(resolve?.(row.programId) ?? row.programId)) : [];
  const asked = useRef(new Set<string>());
  const wanted = missing.map((row) => row.programId).join();
  useEffect(() => {
    const fresh = wanted.split(',').filter((id) => id && !asked.current.has(id));
    if (!resources || fresh.length === 0) return;
    fresh.forEach((id) => asked.current.add(id));
    // Not something the person did: a quiet read, that ends no held copy.
    resources.invalidate([programSpec.path], undefined, { background: true });
    void resources.load(programSpec);
  }, [resources, wanted]);
  return lines;
}
