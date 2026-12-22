import { randomInt } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import type { getDb } from './client'
import * as s from './schema'

type Db = ReturnType<typeof getDb>

// #4943. No look-alikes: no 0/O, no 1/I/L. 31^8 is about 8.5e11 codes.
export const FRIEND_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const FRIEND_CODE_LENGTH = 8

/** The only place a friend code is made (the migration that replaced the old ones aside). */
export function generateFriendCode(): string {
  let body = ''
  for (let i = 0; i < FRIEND_CODE_LENGTH; i++) body += FRIEND_CODE_ALPHABET[randomInt(FRIEND_CODE_ALPHABET.length)]
  return `TAI-${body}`
}

// Spaces and dashes of any kind: a phone's keyboard may swap the hyphen for a longer dash.
const SEPARATORS = /[\s\-\u2010-\u2015]/g
const TYPED_CODE = new RegExp(`^(?:TAI)?([${FRIEND_CODE_ALPHABET}]{${FRIEND_CODE_LENGTH}})$`)

/**
 * What to match `users.friend_code` against for what a person typed: any case, spaces anywhere, the
 * `TAI-` or its dash left out. Anything that is not code-shaped (an email is left alone) is matched
 * upper-cased, as before. `I` is not in the alphabet, so a body can never start with `TAI`.
 */
export function friendCodeFromInput(typed: string): string {
  const match = typed.includes('@') ? null : TYPED_CODE.exec(typed.replace(SEPARATORS, '').toUpperCase())
  return match ? `TAI-${match[1]}` : typed.toUpperCase()
}

/** The driver's error may arrive wrapped, so the whole cause chain is read. */
function isCodeCollision(err: unknown): boolean {
  for (let e = err; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const { code, constraint } = e as { code?: unknown; constraint?: unknown }
    if (code === '23505') return constraint === 'users_friend_code_unique'
  }
  return false
}

/**
 * Gives a user a new code and returns it; null when there is no such user. With `onlyIfMissing` a
 * code already there is kept and returned, so two sign-ins at once end up with the same one. A
 * collision is left to the unique constraint and retried, never checked for before the write.
 */
export async function assignFriendCode(
  db: Db,
  userId: string,
  { onlyIfMissing = false, generate = generateFriendCode }: { onlyIfMissing?: boolean; generate?: () => string } = {},
): Promise<string | null> {
  const own = eq(s.users.id, userId)
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const [written] = await db.update(s.users).set({ friendCode: generate() })
        .where(onlyIfMissing ? and(own, isNull(s.users.friendCode)) : own)
        .returning({ friendCode: s.users.friendCode })
      if (written) return written.friendCode
      const [existing] = await db.select({ friendCode: s.users.friendCode }).from(s.users).where(own).limit(1)
      return existing?.friendCode ?? null
    } catch (err) {
      if (!isCodeCollision(err)) throw err
    }
  }
  throw new Error('Could not generate unique friend code')
}
