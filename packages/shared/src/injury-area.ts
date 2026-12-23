/**
 * The one rule for an injury's body area (#4426, from #4420), importable by the server and the phone, and
 * the one list of areas a new one is picked from ({@link INJURY_AREAS}).
 *
 * Surrounding whitespace is trimmed, every run of inner whitespace becomes one space, and case is ignored
 * when two areas are compared. "Left  shoulder", " left shoulder" and "LEFT SHOULDER" are one area.
 * Case is kept when an area is stored (the person's own wording) and ignored when it is matched. Rows
 * already stored are not rewritten; every reader normalises as it reads.
 *
 * The SQL form of the key lives on the server (`injuryAreaKeySql` in `lib/coach/domains/injury.ts`) and is
 * built from `INJURY_AREA_WHITESPACE` below, so the two cannot disagree about what a space is.
 */

/**
 * #4452. The areas an injury can be logged against from the editors, the Coach and the weekly check-in.
 * An injury filters exercises only when its area names a muscle the exercise library uses (`normalizeMuscle`).
 */
export const INJURY_AREAS = [
  'chest', 'shoulders', 'biceps', 'triceps', 'forearms',
  'abs', 'obliques', 'hip flexors',
  'quads', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors',
  'traps', 'upper back', 'lats', 'lower back',
] as const

/**
 * What counts as whitespace in an injury's area: JavaScript's `\s`, written out once. Postgres' own `\s`
 * follows the database's locale and leaves out the no-break spaces, so the SQL key uses this set instead.
 */
export const INJURY_AREA_WHITESPACE =
  '[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+'

const WHITESPACE_RUN = new RegExp(INJURY_AREA_WHITESPACE, 'g')

/** Surrounding whitespace trimmed, every run of inner whitespace one space. Case is kept. */
export function normalizeInjuryArea(area: string): string {
  return area.replace(WHITESPACE_RUN, ' ').replace(/^ | $/g, '')
}

/** The longest note an injury holds: the bound the injury routes validate. */
export const INJURY_NOTE_MAX = 1000

/** How two notes are compared: case, spacing, outer punctuation and a leading "Also" ignored. */
const noteKey = (text: string) =>
  text.toLowerCase().replace(/\s+/g, ' ').trim().replace(/^(?:also\b[ ,:]*)+/, '').replace(/[ .!?;,]+$/, '')
const noteSentences = (text: string) => text.split(/(?<=[.!?;])\s+|\n+/).map(noteKey).filter(Boolean)

/**
 * The note an injury holds after a new detail is added to it (#4452): the stored note is kept and the
 * detail follows as "Also …". A detail the note already says, sentence for sentence, adds nothing, and a
 * detail that is the stored note written out with more after it is taken as it stands. Nothing is cut
 * here: the caller checks the result against {@link INJURY_NOTE_MAX} and says when it does not fit.
 */
export function mergeInjuryNote(stored: string | null | undefined, added: string | null | undefined): string | null {
  const kept = stored?.trim() ?? ''
  const full = added?.trim() ?? ''
  if (!full) return stored ?? null
  if (!kept) return full
  // "Also left" is joined as "Also left.", not "Also also left.", and a repeat of it adds nothing.
  const detail = full.replace(/^(?:also\b[ ,:]*)+/i, '')
  if (!detail) return stored ?? null
  const have = noteSentences(kept)
  if (noteKey(detail) === noteKey(kept) || noteSentences(detail).every(d => have.includes(d))) return stored ?? null
  const bare = kept.replace(/[ .!?;,]+$/, '').toLowerCase()
  if (full.toLowerCase().startsWith(bare) && !/^[\p{L}\p{N}]/u.test(full.slice(bare.length))) return full
  // "Left" reads "Also left."; "I felt it" and "AC joint" keep their capitals.
  const lowered = /^(?!I\b)\p{Lu}(\p{Ll}|\s|$)/u.test(detail) ? detail[0].toLowerCase() + detail.slice(1) : detail
  return `${kept}${/[.!?]$/.test(kept) ? '' : '.'} Also ${lowered}${/[.!?]$/.test(lowered) ? '' : '.'}`
}

/**
 * The key two spellings of one area share: the normal form, lower case. `core` is `abs` (#5013): the exercise
 * library says the first and {@link INJURY_AREAS} offers the second, so they are one area to the filter and to
 * the one-active-injury rule alike.
 */
export function injuryAreaKey(area: string): string {
  const key = normalizeInjuryArea(area).toLowerCase()
  return key === 'core' ? 'abs' : key
}

/**
 * Characters that draw nothing: zero-width and joiner marks, the soft hyphen, direction marks, variation
 * selectors and control characters. (The zero-width no-break space is already in `INJURY_AREA_WHITESPACE`.)
 * An area made only of these and spaces is blank, like an empty one (#4453, left over from #4433).
 */
const INVISIBLE = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]/g

/** True when the area has nothing a person can see: empty, spaces, zero-width or other invisible characters. */
export function isBlankInjuryArea(area: string): boolean {
  return normalizeInjuryArea(area.replace(INVISIBLE, '')) === ''
}

/** What a person is told when a write would give them a second active injury for one area (#4453). Said once, for the server and the phone. */
export function injuryAreaTakenMessage(area?: string): string {
  const named = area && !isBlankInjuryArea(area) ? ` for ${normalizeInjuryArea(area)}` : ' for this area'
  return `You already have an active injury${named}. Edit that one, or mark it recovered first.`
}

/** The active injury (not recovered, not deleted) of this area other than `selfId`, by the one area key. */
export function conflictingActiveInjury<T extends { id: string; muscleName: string; resolvedDate?: string | null; deletedAt?: string | null }>(
  injuries: readonly T[],
  area: string,
  selfId?: string,
): T | undefined {
  const key = injuryAreaKey(area)
  return injuries.find(i => i.id !== selfId && !i.resolvedDate && !i.deletedAt && injuryAreaKey(i.muscleName) === key)
}
