/**
 * Which program is "the active one" (#5194): the one switched on, else the oldest not deleted.
 * Deleting the active program switches nothing on, so a reader that asks for `isActive` alone finds
 * none while Home and the workout screen carry on with the oldest.
 *
 * The server's SQL form of this rule is `lib/data/postgres/slices/active-program.ts`; keep them the same.
 * A list without `createdAt` keeps its own order, which the programs routes send oldest first.
 */
export interface ActiveProgramCandidate {
  id?: string
  isActive?: boolean
  createdAt?: Date | string | null
  deletedAt?: Date | string | null
}

const age = (p: ActiveProgramCandidate) => {
  const at = p.createdAt ? new Date(p.createdAt).getTime() : NaN
  return Number.isNaN(at) ? null : at
}

function older(a: ActiveProgramCandidate, b: ActiveProgramCandidate): boolean {
  const x = age(a)
  const y = age(b)
  if (x === null || y === null) return false
  return x !== y ? x < y : !!a.id && !!b.id && a.id < b.id
}

export function resolveActiveProgram<T extends ActiveProgramCandidate>(programs: readonly T[]): T | null {
  const live = programs.filter(p => !p.deletedAt)
  const pool = live.some(p => p.isActive) ? live.filter(p => p.isActive) : live
  return pool.reduce<T | null>((best, p) => (best === null || older(p, best) ? p : best), null)
}
