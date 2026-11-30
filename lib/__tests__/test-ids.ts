/**
 * #4204: per-run fixture ids for tests that write to a shared local database.
 *
 * Two `pnpm test` runs (or a run beside CI-style loops) on one database used to collide on fixed fixture
 * ids: the same literal user id inserted twice (`users_pkey`), or one run's teardown deleting a row the
 * other run's writes still referenced (`*_user_id_fkey`, `session_exercises_exercise_id_fkey`).
 *
 * `testId(literal)` keeps the fixed literal as a readable tag in the source and returns a UUID derived from
 * it and a per-process salt. Within one process the same tag always maps to the same id, so a file's
 * setup, assertions and teardown agree; a second process gets different ids. Teardown that deletes by the
 * ids a file built therefore only touches that run's rows.
 */
import { createHash, randomBytes } from 'node:crypto'

const SALT_KEY = Symbol.for('trainingai.testId.salt')
const g = globalThis as unknown as Record<symbol, string | undefined>
const salt: string = (g[SALT_KEY] ??= `${process.pid}:${randomBytes(8).toString('hex')}`)

/** A valid UUID (version 4 layout) that is stable per (tag, process) and differs between processes. */
export function testId(tag: string): string {
  const h = createHash('sha256').update(`${salt}|${tag}`).digest('hex')
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** A name or email unique to this process, for fixtures keyed by a string rather than a UUID. */
export function testName(tag: string): string {
  return `${tag} ${salt.split(':')[1].slice(0, 8)}`
}

/** An email unique to this process: the salt goes into the local part, so the address stays valid. */
export function testEmail(tag: string): string {
  const [local, domain] = tag.split('@')
  return `${local}+${salt.split(':')[1].slice(0, 8)}@${domain}`
}
