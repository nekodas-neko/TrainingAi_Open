/**
 * Typed errors the repository layer throws, so a route can map them to a status instead of letting
 * Next's default handler answer 500.
 *
 * Q-463 — measured across every `app/api` route with a dynamic segment and a write method, called
 * as an authenticated user with a fabricated UUID: **five answered 500** and four of those with an
 * empty body. One cause, repeated: sixteen bare `throw new Error('… not found')` in
 * `lib/data/postgres/`, and routes with nothing mapping them.
 *
 * Three things that costs, each against a rule this repo already wrote:
 *   1. **The sync client retries what can never succeed** — `CLAUDE.md` makes 4xx a poison pill to
 *      quarantine and 5xx a reason to back off and retry. A permanent "not there" reported as 5xx is
 *      classified as transient.
 *   2. **An empty body** makes a client's `res.json()` throw on top of the failure, so it never
 *      renders its error state.
 *   3. **It pollutes `error_events`** — the only view of faults that never reach a human — with
 *      stack traces from correctly-refused requests.
 */

/** Marker property, checked in preference to `instanceof`. Two bundles (the Next server and the
 *  rollup worker's separate esbuild output) can hold two copies of this class, and `instanceof`
 *  silently returns false across them. A string marker cannot. */
const NOT_FOUND_MARKER = 'trainingai/not-found'

export class NotFoundError extends Error {
  readonly __kind = NOT_FOUND_MARKER
  readonly resource?: string

  constructor(resource?: string) {
    super(resource ? `${resource} not found` : 'Not found')
    this.name = 'NotFoundError'
    this.resource = resource
  }
}

export function isNotFoundError(err: unknown): err is NotFoundError {
  return (
    err instanceof NotFoundError ||
    (typeof err === 'object' && err !== null && (err as { __kind?: unknown }).__kind === NOT_FOUND_MARKER)
  )
}

const SAVED_MEAL_DELETED_MARKER = 'trainingai/saved-meal-deleted'

/** #4312. A write named a saved meal this user has deleted. Not a fault: the delete wins, the write
 *  is accepted as a no-op, and the caller answers success so an unsynced phone's outbox moves on.
 *  Marker-checked for the same cross-bundle reason as `NotFoundError`. */
export class SavedMealDeletedError extends Error {
  readonly __kind = SAVED_MEAL_DELETED_MARKER
  constructor() {
    super('Saved meal was deleted')
    this.name = 'SavedMealDeletedError'
  }
}

/** The `warnings` entry `/api/sync/push` returns for a saved-meal write it skipped because that meal
 *  is deleted. The phone treats the change as settled instead of waiting for a read-back. */
export const SAVED_MEAL_DELETED_WARNING = 'skipped: the saved meal was deleted'

export function isSavedMealDeletedError(err: unknown): err is SavedMealDeletedError {
  return (
    err instanceof SavedMealDeletedError ||
    (typeof err === 'object' && err !== null && (err as { __kind?: unknown }).__kind === SAVED_MEAL_DELETED_MARKER)
  )
}

const FOOD_LOG_DELETED_MARKER = 'trainingai/food-log-deleted'

/** #5255. An edit named a food log this user has deleted. As with a saved meal: the delete wins,
 *  nothing is written, and the caller answers success so the phone drops its change. */
export class FoodLogDeletedError extends Error {
  readonly __kind = FOOD_LOG_DELETED_MARKER
  constructor() {
    super('Food log was deleted')
    this.name = 'FoodLogDeletedError'
  }
}

/** The `warnings` entry `/api/sync/push` returns for a food-log edit it skipped. */
export const FOOD_LOG_DELETED_WARNING = 'skipped: the food log was deleted'

/** What the person is told when their change to a food was dropped for that reason. */
export const FOOD_LOG_DELETED_NOTICE = 'A food you changed had been deleted, so the change was not saved.'

export function isFoodLogDeletedError(err: unknown): err is FoodLogDeletedError {
  return (
    err instanceof FoodLogDeletedError ||
    (typeof err === 'object' && err !== null && (err as { __kind?: unknown }).__kind === FOOD_LOG_DELETED_MARKER)
  )
}

const SUPPLEMENT_DELETED_MARKER = 'trainingai/supplement-deleted'

/** #5255. The same for an edit of a deleted supplement's own details. */
export class SupplementDeletedError extends Error {
  readonly __kind = SUPPLEMENT_DELETED_MARKER
  constructor() {
    super('Supplement was deleted')
    this.name = 'SupplementDeletedError'
  }
}

export const SUPPLEMENT_DELETED_WARNING = 'skipped: the supplement was deleted'

export const SUPPLEMENT_DELETED_NOTICE = 'A supplement you changed had been deleted, so the change was not saved.'

export function isSupplementDeletedError(err: unknown): err is SupplementDeletedError {
  return (
    err instanceof SupplementDeletedError ||
    (typeof err === 'object' && err !== null && (err as { __kind?: unknown }).__kind === SUPPLEMENT_DELETED_MARKER)
  )
}

const ACTIVITY_DELETED_MARKER = 'trainingai/activity-deleted'

/** #5256. The same for an edit of a deleted activity. */
export class ActivityDeletedError extends Error {
  readonly __kind = ACTIVITY_DELETED_MARKER
  constructor() {
    super('Activity was deleted')
    this.name = 'ActivityDeletedError'
  }
}

export const ACTIVITY_DELETED_WARNING = 'skipped: the activity was deleted'

export const ACTIVITY_DELETED_NOTICE = 'An activity you changed had been deleted, so the change was not saved.'

export function isActivityDeletedError(err: unknown): err is ActivityDeletedError {
  return (
    err instanceof ActivityDeletedError ||
    (typeof err === 'object' && err !== null && (err as { __kind?: unknown }).__kind === ACTIVITY_DELETED_MARKER)
  )
}

/** #5258. The `warnings` entry for a bedtime whose night has been removed. */
export const SLEEP_NIGHT_REMOVED_WARNING = 'skipped: the night was removed'

export const SLEEP_NIGHT_REMOVED_NOTICE = 'A bedtime you entered was for a night that had been removed, so it was not saved.'

/**
 * There is deliberately **no separate `NotOwnedError` with its own status**, though the backlog
 * entry named one.
 *
 * A row owned by someone else must not be distinguishable from a row that does not exist — that is
 * the reasoning already written into `app/api/nutrition/meal-plans/[id]/route.ts`, this repo's own
 * reference for the correct shape. Two statuses would turn the write surface into a membership
 * oracle for other users' ids. Both conditions are `NotFoundError`, and the resource label is for
 * the log, never for the client.
 */

/**
 * Marker for a refusal whose message was **written to be read by the user**.
 *
 * Q-320 — the routes could not tell one from the other. A caught error's `.message` was used as
 * both the status router (`msg.includes('default')`) and the response body, so a Drizzle failure
 * published `Failed query: select "id", "user_id", …` with the same confidence as "Already friends".
 * Two habits, one variable. Marking the deliberate ones is what separates them: anything unmarked
 * is a fault, gets a fixed string, and keeps its detail in the log.
 *
 * Substring status-matching goes with it. `msg.includes('default')` matched any error carrying the
 * word — the status now travels on the error that chose it.
 */
const USER_FACING_MARKER = 'trainingai/user-facing'

export class UserFacingError extends Error {
  readonly __kind = USER_FACING_MARKER
  readonly status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'UserFacingError'
    this.status = status
  }
}

/** #5099: the program was changed after the copy this save was edited from was read. */
export class ProgramChangedError extends UserFacingError {
  readonly programChanged = true
  constructor() {
    super('This program was changed elsewhere. Nothing was saved.', 409)
    this.name = 'ProgramChangedError'
  }
}

export function isProgramChangedError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { programChanged?: unknown }).programChanged === true
}

export function isUserFacingError(err: unknown): err is UserFacingError {
  return (
    err instanceof UserFacingError ||
    (typeof err === 'object' && err !== null && (err as { __kind?: unknown }).__kind === USER_FACING_MARKER)
  )
}

/**
 * #4082 review: a write that gave up waiting for a lock another writer held, or was ended as a deadlock
 * victim, and wrote nothing. A refusal ("busy, try again"), not a fault: it is a `UserFacingError` with
 * status 409, so every route that already maps refusals answers it, and a caller that can carry on
 * without the write (the program-phase sync on a read) recognises it by its marker.
 */
const BUSY_MARKER = 'trainingai/busy'

export class BusyError extends UserFacingError {
  readonly __busy = BUSY_MARKER

  constructor(message = 'That is busy saving another change. Nothing was changed; try again in a moment.') {
    super(message, 409)
    this.name = 'BusyError'
  }
}

export function isBusyError(err: unknown): err is BusyError {
  return err instanceof BusyError || (typeof err === 'object' && err !== null && (err as { __busy?: unknown }).__busy === BUSY_MARKER)
}

/**
 * #4581: a write that needs a read to decide what to store, and that read was lost. Nothing was
 * written; the same write sent again stores what a write that never failed would have. Thrown only
 * when the read failed for a reason that passes (a dropped connection, a timeout): the typed error
 * itself carries no retry mark, so `isRetryableWriteError` classes it by its CAUSE, and a read that
 * fails the same way every time is refused like any other error (counted, set aside after the
 * existing five attempts) instead of being held for ever. The cores do not throw it for such a cause
 * at all: they store the write without the state, as before this change, and report it.
 * Marker property for the same reason as the errors above: two bundles can hold two copies of the class.
 */
const LOST_READ_MARKER = 'trainingai/lost-read'
/** The tail of its message: a per-mutation push answer carries only text, and the route recognises this one by it. */
export const LOST_READ_TEXT = ' could not be read; nothing was stored. Try again in a moment.'
/** The `warnings` entry of a push whose write was stored without a read it could not make (a deterministic failure). */
export const STORED_WITHOUT_READ_WARNING = 'stored without a read it could not make'

export class LostReadError extends Error {
  readonly __lostRead = LOST_READ_MARKER
  /** The read that failed, for the server error report (never a value). */
  readonly read: string

  constructor(read: string, cause?: unknown) {
    super(`${read}${LOST_READ_TEXT}`, cause === undefined ? undefined : { cause })
    this.name = 'LostReadError'
    this.read = read
  }
}

export function isLostReadError(err: unknown): err is LostReadError {
  return err instanceof LostReadError || (typeof err === 'object' && err !== null && (err as { __lostRead?: unknown }).__lostRead === LOST_READ_MARKER)
}

/** How `pushMutations` opens the warning for a body-metric field it stored the row without (#5012). */
export const VALUE_DISCARDED_WARNING_PREFIX = 'Out-of-range value(s) discarded: '
