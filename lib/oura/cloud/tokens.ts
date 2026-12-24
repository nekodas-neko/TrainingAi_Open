// A user's Oura Cloud connection (#2858): connect, get a usable access token, report, disconnect.
//
// This is where plaintext tokens exist, briefly: they arrive from `client.ts`, are encrypted with
// `token-cipher.ts`, and only ciphertext reaches the store. A token is never logged or returned to a
// browser.
//
// **Refresh before expiry.** `getOuraAccessToken` refreshes when the access token has less than
// `REFRESH_MARGIN_MS` left, so a caller never sends an expired one. Oura rotates the refresh token
// on every use, so two refreshes racing with the same one would leave the loser holding a dead
// token: refreshes are single-flight per user within the process. Across replicas the loser gets
// `invalid_grant`, reads the winner's row, and uses it.
//
// **A refused grant is recorded (#3204).** When Oura refuses a refresh with `invalid_grant`, or
// refuses a freshly refreshed token on the scope-free `personal_info` read (`confirmOuraTokenRefused`),
// `oura_tokens.reauth_required_at` is set. From then on `getOuraAccessToken` refuses without asking
// Oura, and the readiness payload reports the connection as not delivering, until new tokens are
// saved (a connect, which clears the mark).
import type { OuraCloudTokenRow, SaveOuraCloudTokensInput } from '@/lib/data/postgres/slices/oura-cloud-tokens'
import { exchangeAuthorizationCode, fetchOuraUserId, OuraGrantRejectedError, OuraUnavailableError, refreshAccessToken, revokeAccessToken } from './client'
import { grantedOuraScopes, type OuraOAuthConfig } from './config'
import { decryptOuraToken, encryptOuraToken, OuraTokenKeyMissingError } from './token-cipher'
import { startOuraConnectBackfill } from './backfill'
import { clearRingBatteryBackoff } from './ring-battery-backoff'
import { reportOuraCloudIssue } from './report'

/**
 * Refresh when less than this is left. The expiry is what Oura's token answer says (`expires_in`);
 * the pinned spec does not state a lifetime, and every production grant so far has carried 30 days
 * (#3795), so a refresh is rare and its loss is costly.
 */
export const REFRESH_MARGIN_MS = 10 * 60 * 1000

/**
 * How many times the refreshed pair is saved before giving up, and the waits between tries (#3795).
 * Oura rotates the refresh token on use: once it has answered, the only copy of the new one is in
 * memory, and a save that is not retried loses the grant at the next refresh.
 */
export const TOKEN_SAVE_ATTEMPTS = 3
export const TOKEN_SAVE_BACKOFF_MS: readonly number[] = [250, 1000]

/**
 * Oura refreshed the grant but the new pair could not be stored (#3795). The old refresh token is
 * spent, so the next refresh will be refused and the user will have to connect again.
 */
export class OuraTokenSaveFailedError extends Error {
  constructor(readonly attempts: number) {
    super(`The refreshed Oura tokens could not be saved after ${attempts} attempts`)
    this.name = 'OuraTokenSaveFailedError'
  }
}

/** A database error described by its class and code only: never its message, which could quote a value. */
function describeSaveError(err: unknown): string {
  if (!(err instanceof Error)) return 'unknown'
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? `${err.name} ${code}` : err.name
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** The slice of the repository this module needs, so tests can hand it a fake. */
export interface OuraTokenStore {
  getOuraCloudTokens(userId: string): Promise<OuraCloudTokenRow | null>
  saveOuraCloudTokens(userId: string, input: SaveOuraCloudTokensInput): Promise<void>
  /** #4314: a refresh's save. Updates the row read at `unchangedSince` only; false when it is gone or newer. */
  saveRefreshedOuraCloudTokens(userId: string, input: SaveOuraCloudTokensInput, unchangedSince: Date): Promise<boolean>
  markOuraCloudReauthRequired(userId: string, unchangedSince: Date): Promise<boolean>
  /** #2861: when the feed last spoke; see `freshness.ts`. */
  touchOuraCloudWebhook(userId: string): Promise<void>
  touchOuraCloudData(userId: string): Promise<void>
  /** Deletes the row and returns the access token it held, still encrypted; null when there was none. */
  deleteOuraCloudTokens(userId: string): Promise<string | null>
  getUserIdByOuraUserId(ouraUserId: string): Promise<string | null>
}

/** The Oura account is already linked to another user here (`oura_tokens.oura_user_id` is unique). */
export class OuraAccountInUseError extends Error {
  constructor() {
    super('This Oura account is already connected to another TrainingAI user.')
    this.name = 'OuraAccountInUseError'
  }
}

/** The user has to connect again: the refresh token was revoked, rotated away, or expired. */
export class OuraReauthRequiredError extends Error {
  constructor() {
    super('The Oura connection has to be renewed by connecting again.')
    this.name = 'OuraReauthRequiredError'
  }
}

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === '23505') return true
  }
  return false
}

function encrypted(userId: string, grant: { accessToken: string; refreshToken: string }) {
  return {
    accessToken: encryptOuraToken(grant.accessToken, userId, 'access_token'),
    refreshToken: encryptOuraToken(grant.refreshToken, userId, 'refresh_token'),
  }
}

/** A grant Oura issued for one consent, with the Oura account it belongs to. Not stored yet. */
export interface OuraGrant {
  accessToken: string
  refreshToken: string
  expiresAt: Date
  scope: string | null
  ouraUserId: string
}

/** Trades the code for tokens and learns which Oura account they belong to. Stores nothing. */
export async function exchangeOuraCode(config: OuraOAuthConfig, code: string): Promise<OuraGrant> {
  const grant = await exchangeAuthorizationCode(config, code)
  const ouraUserId = await fetchOuraUserId(grant.accessToken)
  return { ...grant, ouraUserId }
}

/**
 * Stores a grant for `userId`. The caller must already have proved that the request committing it
 * is authenticated as `userId` (see the callback and `/api/oura/connect/complete`).
 *
 * Once stored, the history read starts in the background (#2859, `backfill.ts`): both connect legs,
 * web and native, finish here, so this is the one place it hooks in. `afterConnect` is replaceable
 * for tests.
 */
export async function storeOuraGrant(
  store: OuraTokenStore, userId: string, grant: OuraGrant,
  afterConnect: (userId: string) => void = startOuraConnectBackfill,
): Promise<void> {
  try {
    await store.saveOuraCloudTokens(userId, {
      ...encrypted(userId, grant),
      expiresAt: grant.expiresAt,
      scope: grant.scope,
      ouraUserId: grant.ouraUserId,
    })
  } catch (err) {
    if (!isUniqueViolation(err)) throw err
    // The only other unique key is `oura_user_id`. Two finishes of the same connect racing each
    // other (the app delivering one return twice) collide on it too: both insert for this user, and
    // `ON CONFLICT (user_id)` covers only one key. Then the row that won is this user's, holding the
    // same grant, and revoking would kill the token just stored (#2911 review).
    const holder = await store.getUserIdByOuraUserId(grant.ouraUserId)
    if (holder !== userId) {
      // Do not leave a live grant behind for an account we refused to store.
      await revokeAccessToken(grant.accessToken)
      throw new OuraAccountInUseError()
    }
  }
  clearRingBatteryBackoff(userId)
  afterConnect(userId)
}

/** Refuses a grant: revokes it at Oura (best effort) and stores nothing. */
export async function discardOuraGrant(grant: Pick<OuraGrant, 'accessToken'>): Promise<void> {
  await revokeAccessToken(grant.accessToken)
}

/** Exchange and store in one step, for a request already authenticated as `userId`. */
export async function connectOuraAccount(store: OuraTokenStore, config: OuraOAuthConfig, userId: string, code: string): Promise<void> {
  await storeOuraGrant(store, userId, await exchangeOuraCode(config, code))
}

export interface OuraConnection {
  connected: boolean
  scope: string | null
  expiresAt: string | null
  /** #2861: when the last verified webhook event arrived (ISO), or null before the first. */
  lastWebhookAt?: string | null
  /** #2861: when Oura data was last written for the user (ISO), or null before the first. */
  lastDataAt?: string | null
  /** Present (and `true`) only when Oura refused the grant (#3204): the user has to connect again. */
  reauthRequired?: true
}

/**
 * Connected means both tokens are stored and open under this key, not merely that a row exists, and
 * that Oura has not refused the grant (#3227). A refused grant reads as not connected with
 * `reauthRequired`, so the existing screens offer "Connect" again; a connect clears the mark.
 */
export async function getOuraConnection(store: OuraTokenStore, userId: string): Promise<OuraConnection> {
  const row = await store.getOuraCloudTokens(userId)
  const stored = !!row &&
    decryptOuraToken(row.accessToken, userId, 'access_token') !== null &&
    decryptOuraToken(row.refreshToken, userId, 'refresh_token') !== null
  // #3794: when the data last arrived stays in the answer, so the app can show it going stale.
  if (stored && row.reauthRequiredAt) {
    return {
      connected: false, scope: null, expiresAt: null, reauthRequired: true,
      lastWebhookAt: row.lastWebhookAt?.toISOString() ?? null,
      lastDataAt: row.lastDataAt?.toISOString() ?? null,
    }
  }
  if (!row || !stored) return { connected: false, scope: null, expiresAt: null }
  return {
    connected: true,
    scope: row.scope,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastWebhookAt: row.lastWebhookAt?.toISOString() ?? null,
    lastDataAt: row.lastDataAt?.toISOString() ?? null,
  }
}

/**
 * The scopes the user's stored grant covers (`grantedOuraScopes`), or `null` when there is no row or
 * it carries no scope string. Read it after `getOuraAccessToken`, so a refresh's answer counts.
 */
export async function getOuraGrantedScopes(store: Pick<OuraTokenStore, 'getOuraCloudTokens'>, userId: string): Promise<ReadonlySet<string> | null> {
  const row = await store.getOuraCloudTokens(userId)
  return grantedOuraScopes(row?.scope)
}

const inFlight = new Map<string, Promise<string | null>>()

/**
 * A usable access token for the user, refreshed first when it is near expiry. `null` when the user
 * has no usable connection. Throws `OuraReauthRequiredError` when Oura refused the refresh, or
 * refused the grant earlier (`reauth_required_at`, #3204: a grant Oura has refused is not sent to it
 * again), and the client's `OuraUnavailableError` when Oura could not be reached.
 */
export async function getOuraAccessToken(
  store: OuraTokenStore, config: OuraOAuthConfig, userId: string, now: () => number = Date.now,
): Promise<string | null> {
  const row = await store.getOuraCloudTokens(userId)
  if (!row) return null
  const accessToken = decryptOuraToken(row.accessToken, userId, 'access_token')
  const refreshToken = decryptOuraToken(row.refreshToken, userId, 'refresh_token')
  if (!accessToken || !refreshToken) return null
  if (row.reauthRequiredAt) throw new OuraReauthRequiredError()
  if (row.expiresAt && row.expiresAt.getTime() - now() > REFRESH_MARGIN_MS) return accessToken
  return refreshOnce(store, config, userId, refreshToken, row, now)
}

/** One refresh per user at a time in this process; a caller arriving mid-refresh shares its answer. */
function refreshOnce(
  store: OuraTokenStore, config: OuraOAuthConfig, userId: string, refreshToken: string, row: OuraCloudTokenRow,
  now: () => number,
): Promise<string | null> {
  const running = inFlight.get(userId)
  if (running) return running
  const refresh = refreshNow(store, config, userId, refreshToken, row.updatedAt, row.scope, now)
    .finally(() => inFlight.delete(userId))
  inFlight.set(userId, refresh)
  return refresh
}

async function refreshNow(
  store: OuraTokenStore, config: OuraOAuthConfig, userId: string, refreshToken: string, readAt: Date, storedScope: string | null,
  now: () => number,
): Promise<string | null> {
  try {
    const grant = await refreshAccessToken(config, refreshToken, now())
    // A refresh answer may leave `scope` out. Writing that `null` would make the grant read as
    // "covers everything" and bring back the 401 stop on an unshared type (#2974), so keep the stored list.
    const saved = await saveRefreshedGrant(store, userId, { ...encrypted(userId, grant), expiresAt: grant.expiresAt, scope: grant.scope ?? storedScope }, readAt)
    if (!saved) return supersededBy(store, userId, grant.accessToken)
    clearRingBatteryBackoff(userId)
    return grant.accessToken
  } catch (err) {
    if (!(err instanceof OuraGrantRejectedError) || err.oauthError !== 'invalid_grant') throw err
    // Another replica may have used this refresh token a moment ago. If the row moved on and now
    // holds a fresh token, that is the answer; otherwise the grant is really gone.
    const latest = await store.getOuraCloudTokens(userId)
    if (!latest) return null // #4314: disconnected meanwhile
    if (latest.updatedAt.getTime() > readAt.getTime() && latest.expiresAt && latest.expiresAt.getTime() - now() > REFRESH_MARGIN_MS) {
      const token = decryptOuraToken(latest.accessToken, userId, 'access_token')
      if (token) return token
    }
    // #3204: recorded, so the connection stops reading as connected. Guarded by the row this refresh
    // token came from: a save since holds other tokens, and Oura refused this one, not those. A failed
    // write throws, and this call fails rather than leaving the grant looking alive.
    await store.markOuraCloudReauthRequired(userId, readAt)
    throw new OuraReauthRequiredError()
  }
}

/**
 * #4314: the row a refresh read is no longer there to write to. Disconnected: nothing is stored, the
 * grant Oura just issued is revoked (best effort) and the answer is "not connected". Connected again:
 * the newer row is kept and its token used; nothing is revoked, as that could end the new connection.
 */
async function supersededBy(store: OuraTokenStore, userId: string, unstoredAccessToken: string): Promise<string | null> {
  const latest = await store.getOuraCloudTokens(userId)
  if (!latest) {
    await revokeAccessToken(unstoredAccessToken)
    return null
  }
  if (latest.reauthRequiredAt) throw new OuraReauthRequiredError()
  return decryptOuraToken(latest.accessToken, userId, 'access_token')
}

/**
 * Saves a refreshed pair, trying `TOKEN_SAVE_ATTEMPTS` times (#3795). When every try fails it is
 * reported under `refresh:save-failed`, with the database error's class and code only, and
 * `OuraTokenSaveFailedError` is thrown. It sits outside the `invalid_grant` handling in `refreshNow`.
 */
async function saveRefreshedGrant(
  store: OuraTokenStore, userId: string, input: SaveOuraCloudTokensInput, readAt: Date,
): Promise<boolean> {
  let last: unknown
  for (let attempt = 1; attempt <= TOKEN_SAVE_ATTEMPTS; attempt++) {
    try {
      return await store.saveRefreshedOuraCloudTokens(userId, input, readAt)
    } catch (err) {
      last = err
      if (attempt < TOKEN_SAVE_ATTEMPTS) await wait(TOKEN_SAVE_BACKOFF_MS[attempt - 1] ?? 1000)
    }
  }
  const message = `Oura refreshed the grant, and saving the new tokens failed ${TOKEN_SAVE_ATTEMPTS} times (${describeSaveError(last)}); the next refresh will be refused`
  console.error(`[oura] ${message}`)
  reportOuraCloudIssue('refresh:save-failed', message, { userId })
  throw new OuraTokenSaveFailedError(TOKEN_SAVE_ATTEMPTS)
}

/** What a forced refresh did (#3795, the `oura-force-refresh` agent job). Never carries a token. */
export type OuraForcedRefreshReport =
  | {
    dryRun: true
    /** Tokens are stored and open under this key. */
    stored: boolean
    reauthRequired: boolean
    expiresAt: string | null
    /** A real run would ask Oura for a refresh: tokens stored, and the grant not already refused. */
    wouldRefresh: boolean
  }
  | {
    dryRun: false
    outcome: 'refreshed' | 'refused' | 'save_failed' | 'unavailable' | 'rejected' | 'not_connected' | 'reauth_required'
    /** The expiry stored before the run, and after it (the new one when it refreshed). */
    previousExpiresAt: string | null
    expiresAt: string | null
    /** What went wrong, safe to log: an error class, an OAuth error code, never a token. */
    detail: string | null
  }

/**
 * Forces one refresh for `userId`, whatever the stored expiry, through `refreshOnce` and so through
 * `refreshNow`: the same save retries, the same `invalid_grant` handling, single-flight with any
 * refresh already running. A dry run reads the row and asks Oura nothing.
 */
export async function forceOuraTokenRefresh(
  store: OuraTokenStore, config: OuraOAuthConfig, userId: string, dryRun: boolean, now: () => number = Date.now,
): Promise<OuraForcedRefreshReport> {
  const row = await store.getOuraCloudTokens(userId)
  const refreshToken = row ? decryptOuraToken(row.refreshToken, userId, 'refresh_token') : null
  const accessOpens = row ? decryptOuraToken(row.accessToken, userId, 'access_token') !== null : false
  const stored = !!row && !!refreshToken && accessOpens
  const previousExpiresAt = row?.expiresAt?.toISOString() ?? null
  const reauthRequired = !!row?.reauthRequiredAt
  if (dryRun) return { dryRun: true, stored, reauthRequired, expiresAt: previousExpiresAt, wouldRefresh: stored && !reauthRequired }
  const done = (outcome: Extract<OuraForcedRefreshReport, { dryRun: false }>['outcome'], expiresAt: string | null, detail: string | null = null) =>
    ({ dryRun: false as const, outcome, previousExpiresAt, expiresAt, detail })
  if (!row || !stored || !refreshToken) return done('not_connected', previousExpiresAt)
  if (reauthRequired) return done('reauth_required', previousExpiresAt)
  try {
    if (await refreshOnce(store, config, userId, refreshToken, row, now) === null) return done('not_connected', previousExpiresAt)
  } catch (err) {
    if (err instanceof OuraReauthRequiredError) return done('refused', previousExpiresAt, 'invalid_grant')
    if (err instanceof OuraTokenSaveFailedError) return done('save_failed', previousExpiresAt, err.message)
    if (err instanceof OuraUnavailableError) return done('unavailable', previousExpiresAt, err.status != null ? `status ${err.status}` : err.name)
    if (err instanceof OuraGrantRejectedError) return done('rejected', previousExpiresAt, `${err.status}${err.oauthError ? ` ${err.oauthError}` : ''}`)
    throw err
  }
  const after = await store.getOuraCloudTokens(userId)
  return done('refreshed', after?.expiresAt?.toISOString() ?? null)
}

/**
 * What a 401 on a route the grant covers meant (`confirmOuraTokenRefused`):
 *  - `type_refused`: the token works; Oura refused that one type (a scope our map guessed wrong).
 *  - `refreshed`: the old access token was dead, and a fresh one that works is stored now.
 *  - `reauth`: the grant is gone. Recorded, unless the row moved on meanwhile.
 */
export type OuraRefusalVerdict = 'type_refused' | 'refreshed' | 'reauth'

/** True when `personal_info` answers for `token`, false on a 401. Anything else propagates. */
async function tokenAnswers(token: string): Promise<boolean> {
  try {
    await fetchOuraUserId(token)
    return true
  } catch (err) {
    if (err instanceof OuraUnavailableError && err.status === 401) return false
    throw err
  }
}

/**
 * Called after Oura answered 401 to `refused`, a token from `getOuraAccessToken`, on a route the grant
 * covers by our scope map (#3204). A 401 alone does not prove the grant is gone: Oura answers it for a
 * type whose scope was not granted too, and the map is partly a guess (`OURA_SCOPE_FOR`). So:
 *  1. `refused` is tried on `personal_info`, which needs no scope beyond the `personal` every stored
 *     grant has (connecting reads it, `exchangeOuraCode`). If it answers, the refusal was the type's.
 *  2. Otherwise a fresh token: the one another request has stored since, else a refresh made now,
 *     whatever its expiry. A refresh ending in `invalid_grant` is recorded by `refreshNow`.
 *  3. The fresh token is tried on `personal_info`. If Oura refuses it too, the grant is recorded as
 *     refused, guarded by the row the fresh token came from.
 * Oura unreachable at any step propagates, and nothing is recorded. Never logs or returns a token.
 */
export async function confirmOuraTokenRefused(
  store: OuraTokenStore, config: OuraOAuthConfig, userId: string, refused: string, now: () => number = Date.now,
): Promise<OuraRefusalVerdict> {
  if (await tokenAnswers(refused)) return 'type_refused'
  const row = await store.getOuraCloudTokens(userId)
  if (!row || row.reauthRequiredAt) return 'reauth'
  const stored = decryptOuraToken(row.accessToken, userId, 'access_token')
  const refreshToken = decryptOuraToken(row.refreshToken, userId, 'refresh_token')
  if (!stored || !refreshToken) return 'reauth'
  let fresh: string | null
  try {
    fresh = stored !== refused ? stored : await refreshOnce(store, config, userId, refreshToken, row, now)
  } catch (err) {
    if (err instanceof OuraReauthRequiredError) return 'reauth'
    throw err
  }
  if (fresh === null) return 'reauth'
  if (await tokenAnswers(fresh)) return 'refreshed'
  const latest = await store.getOuraCloudTokens(userId)
  if (latest && decryptOuraToken(latest.accessToken, userId, 'access_token') === fresh) {
    await store.markOuraCloudReauthRequired(userId, latest.updatedAt)
  }
  return 'reauth'
}

/**
 * Revokes the access token at Oura (best effort) and deletes the row. The row goes even when the
 * revoke fails, the stored value no longer decrypts, or `OURA_TOKEN_KEY` is missing: the user asked
 * to disconnect, and keeping a credential they asked us to forget is the worse failure.
 */
export async function disconnectOuraAccount(store: OuraTokenStore, userId: string): Promise<{ deleted: boolean; revoked: boolean }> {
  const row = await store.getOuraCloudTokens(userId)
  if (!row) return { deleted: false, revoked: false }
  let accessToken: string | null = null
  try {
    accessToken = decryptOuraToken(row.accessToken, userId, 'access_token')
  } catch (err) {
    // Without the key there is nothing to revoke with, but the row still goes.
    if (!(err instanceof OuraTokenKeyMissingError)) throw err
  }
  let revoked = accessToken ? await revokeAccessToken(accessToken) : false
  const stored = await store.deleteOuraCloudTokens(userId)
  // #4314: a renewal saved while the revoke was in flight left a newer grant in the row just deleted.
  const newer = stored && accessToken ? decryptedOrNull(stored, userId) : null
  if (newer && newer !== accessToken) revoked = await revokeAccessToken(newer)
  return { deleted: stored !== null, revoked }
}

/** Best effort: the row is already gone, so a token that cannot be read is only not revoked. */
function decryptedOrNull(stored: string, userId: string): string | null {
  try {
    return decryptOuraToken(stored, userId, 'access_token')
  } catch {
    return null
  }
}

/**
 * The plaintext access token to revoke later, read WITHOUT deleting the row. A wipe (account
 * deletion, an admin reset) reads this first, runs its transaction, and revokes at Oura only after
 * the commit: the revoke cannot be undone, the wipe can fail and roll back, and a rolled-back wipe
 * must not leave the person disconnected from Oura. Null when there is no connection or no usable key.
 */
export async function readOuraAccessTokenForRevoke(store: OuraTokenStore, userId: string): Promise<string | null> {
  const row = await store.getOuraCloudTokens(userId)
  if (!row) return null
  try {
    return decryptOuraToken(row.accessToken, userId, 'access_token')
  } catch (err) {
    if (!(err instanceof OuraTokenKeyMissingError)) throw err
    return null
  }
}

/** Revokes a token read by `readOuraAccessTokenForRevoke`. The row is already gone with the wipe. */
export async function revokeOuraAccessToken(accessToken: string): Promise<boolean> {
  return revokeAccessToken(accessToken)
}
