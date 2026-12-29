// Oura's webhook (#2859): the verification challenge, the signature check, and what one event does.
//
// From the pinned spec (`tags` → "Webhook Subscription Routes"):
//   - Verification: `GET <callback>?verification_token=…&challenge=…`, answered `{ "challenge": … }`
//     when the token is ours, 401 otherwise.
//   - Events: `POST <callback>` with `x-oura-signature` (HMAC-SHA256 of `x-oura-timestamp` followed by
//     the JSON body, keyed with the app's client secret, upper-case hex) and a small body naming the
//     document: `{ event_type, data_type, object_id, event_time, user_id }`.
//   - Answer within 10 s. The document read gets `WEBHOOK_DOCUMENT_TIMEOUT_MS` of it (#3795 item 3):
//     a slow read fails to a 503 and Oura's retry reads again, instead of a late answer that Oura
//     retries anyway while the work repeats. Oura retries a failed delivery about ten times over an hour, and a 410
//     CANCELS the subscription, so this module never asks the route for a 410.
//
// The route is public and unauthenticated, so everything here fails closed: no settings, no
// signature, a stale timestamp or a body that is not the spec's shape is refused before any lookup.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { safeCompare } from '@/lib/security/constant-time'
import type { OuraOAuthConfig } from './config'
import { OuraUnavailableError } from './client'
import type { WorkoutRepository } from '@/lib/data/repository'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { describeRefusal, fetchOuraDocument, fetchOuraHeartRate, fetchOuraRingBattery, OuraForbiddenError, OuraUnauthorizedError } from './data'
import { isOuraEntryType, isOuraTypeShared, mapHeartRateRows, mapOuraDocuments, mapRingBatteryRows, ouraTagRecordId, OURA_DELETE_TYPES, OURA_DOCUMENT_TYPES, OURA_ENTRY_SOURCE, type OuraDocumentType } from './documents'
import { reportOuraCloudIssue } from './report'
import { isRingBatteryBackedOff, markRingBatteryRefused, resetRingBatteryBackoff } from './ring-battery-backoff'
import { stampOuraData, stampOuraWebhook } from './freshness'
import { reattributeAfterHeartRate, refreshStillRhrAfterHeartRate, writeOuraCloudData, type OuraBatteryStore, type OuraCloudWriteCounts, type OuraCloudWriter, type OuraWorkoutHrReattribute } from './ingest'
import type { StillRhrRefresh } from './still-rhr'
import { withNightRescore, type NightRescoreTarget } from '@/lib/health/rescore-nights'
import { confirmOuraTokenRefused, getOuraAccessToken, getOuraGrantedScopes, OuraReauthRequiredError, type OuraRefusalVerdict, type OuraTokenStore } from './tokens'
import { logWarn } from '@/lib/observability/log-error'

/** The webhook settings, from the environment. `null` when any is missing: the route answers 503. */
export interface OuraWebhookConfig {
  oauth: OuraOAuthConfig
  /** `OURA_WEBHOOK_CALLBACK_URL`: where Oura posts, registered with each subscription. */
  callbackUrl: string
  /** `OURA_WEBHOOK_VERIFICATION_TOKEN`: what Oura echoes back on the verification GET. */
  verificationToken: string
}

export function ouraWebhookConfig(oauth: OuraOAuthConfig | null, env: NodeJS.ProcessEnv = process.env): OuraWebhookConfig | null {
  const callbackUrl = env.OURA_WEBHOOK_CALLBACK_URL?.trim()
  const verificationToken = env.OURA_WEBHOOK_VERIFICATION_TOKEN?.trim()
  if (!oauth || !callbackUrl || !verificationToken) return null
  try {
    const { protocol } = new URL(callbackUrl)
    if (protocol !== 'https:' && protocol !== 'http:') return null
  } catch {
    return null
  }
  return { oauth, callbackUrl, verificationToken }
}

/** True when the verification GET carries our token. Constant-time. */
export function isOurVerificationToken(config: OuraWebhookConfig, token: string): boolean {
  return safeCompare(token, config.verificationToken)
}

/**
 * How far an event's `x-oura-timestamp` may sit from now. The past bound covers Oura's hour of
 * retries with room to spare; the future bound is clock skew. A replay inside the window can only
 * make us re-read a document we are allowed to read, and the write is idempotent.
 */
export const MAX_EVENT_AGE_MS = 2 * 60 * 60 * 1000
export const MAX_EVENT_SKEW_MS = 5 * 60 * 1000

/** Seconds or milliseconds since the epoch, as a number of ms; `null` when it is not one. */
function timestampMs(raw: string): number | null {
  if (!/^\d{9,14}$/.test(raw)) return null
  const n = Number(raw)
  return n < 1e12 ? n * 1000 : n
}

function hmacHex(secret: string, message: string): string {
  return createHmac('sha256', secret).update(message, 'utf8').digest('hex').toUpperCase()
}

function sameHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

export type SignatureVerdict = 'ok' | 'missing' | 'stale' | 'mismatch'

/**
 * Checks an event's signature over the body exactly as received. The spec's sample signs
 * `timestamp + JSON.stringify(body)` of the parsed body, which equals the raw text whenever Oura sends
 * compact JSON; the re-serialised form is also accepted so a whitespace difference does not drop a
 * genuine event. Both need the client secret, so accepting either does not widen who can sign.
 */
export function verifyOuraSignature(
  secret: string, signature: string | null, timestamp: string | null, rawBody: string, now = Date.now(),
): SignatureVerdict {
  if (!signature || !timestamp) return 'missing'
  const at = timestampMs(timestamp.trim())
  if (at == null || at < now - MAX_EVENT_AGE_MS || at > now + MAX_EVENT_SKEW_MS) return 'stale'
  const given = signature.trim().replace(/^sha256=/i, '').toUpperCase()
  if (!/^[0-9A-F]{64}$/.test(given)) return 'mismatch'
  if (sameHex(given, hmacHex(secret, timestamp.trim() + rawBody))) return 'ok'
  let reserialised: string | null = null
  try { reserialised = JSON.stringify(JSON.parse(rawBody)) } catch { /* not JSON: no second form */ }
  if (reserialised !== null && reserialised !== rawBody && sameHex(given, hmacHex(secret, timestamp.trim() + reserialised))) return 'ok'
  return 'mismatch'
}

/** The event body, per the spec's description. Unknown members are ignored, not refused. */
export const OuraWebhookEvent = z.object({
  event_type: z.enum(['create', 'update', 'delete']),
  data_type: z.string().min(1).max(64),
  object_id: z.string().min(1).max(256),
  user_id: z.string().min(1).max(256),
  event_time: z.string().max(64).optional(),
})
export type OuraWebhookEvent = z.infer<typeof OuraWebhookEvent>

export type OuraWebhookOutcome =
  /** The document was read and written. */
  | { result: 'written'; counts: OuraCloudWriteCounts }
  /** A delete was applied: a sleep period, workout, session, tag or rest period tombstoned (0 when we held none). */
  | { result: 'deleted'; rows: number }
  /** Nothing to do: a data type we do not store, or a delete of a type we keep no tombstone for. */
  | { result: 'ignored'; reason: string }
  /** Nobody here is connected to that Oura account (any more), or their connection cannot be used. */
  | { result: 'unknown_user' }
  /** Oura no longer has the document (404). */
  | { result: 'not_found' }
  /** Oura sent the document and it did not match the spec's model; reported (#3795 item 2). */
  | { result: 'invalid_document' }
  /** The connection needs the user to connect again; retrying will not help. */
  | { result: 'reauth' }
  /** Oura refused this data type for the user (membership or consent). */
  | { result: 'forbidden' }

export type OuraWebhookDeps = {
  repo: OuraCloudWriter & OuraTokenStore & OuraHeartRateReader & OuraBatteryStore & { getUserIdByOuraUserId(ouraUserId: string): Promise<string | null> }
  config: OuraOAuthConfig
  /** #5232: told whose account the event is for, so a fault further on can be recorded against them. */
  onUser?: (userId: string) => void
  /** Starts the heart-rate catch-up for a user; replaceable for tests. Default: `startOuraCloudHeartRateCatchUp`. */
  heartRate?: (userId: string) => void
  /** #3069: starts the ring-battery read for a user; replaceable for tests. Default: `startOuraCloudRingBatteryCatchUp`. */
  ringBattery?: (userId: string) => void
  /** #3079: re-scores a recent night a sleep event changed or deleted (`rescore-nights.ts`). */
  rescore?: NightRescoreTarget
  /**
   * #3078: re-attributes completed workouts whose window the heart-rate catch-up just changed
   * (`workoutHrReattributor`). Without it the catch-up writes heart rate and nothing else.
   */
  workoutHr?: OuraWorkoutHrReattribute
  /** #2634: refreshes the still-period resting HR of the days a write could change (`stillRhrRefresher`). */
  stillRhr?: StillRhrRefresh
  /** #3779: told after a document is written, so a walking-plan day its steps finish is marked done.
   *  Fire-and-forget: it must not throw or delay the answer to Oura. */
  afterWrite?: (userId: string) => void
}

/**
 * How long the webhook waits for Oura's document (#3795 item 3). Oura wants an answer within 10 s, and
 * the write and re-score come after the read; a read slower than this is answered 503 for a retry.
 */
export const WEBHOOK_DOCUMENT_TIMEOUT_MS = 4_000

function isStoredType(t: string): t is OuraDocumentType {
  return Object.prototype.hasOwnProperty.call(OURA_DOCUMENT_TYPES, t)
}

/**
 * Handles one verified event. Throws only the client's `OuraUnavailableError` (and database errors): those are
 * worth Oura's retry, so the route answers 503 for them. Every other outcome is final and answered 200.
 */
export async function handleOuraWebhookEvent(deps: OuraWebhookDeps, event: OuraWebhookEvent): Promise<OuraWebhookOutcome> {
  if (!isStoredType(event.data_type)) return { result: 'ignored', reason: `data_type ${event.data_type} is not stored` }
  const userId = await deps.repo.getUserIdByOuraUserId(event.user_id)
  if (!userId) return { result: 'unknown_user' }
  deps.onUser?.(userId)
  // #4991: nothing is read or written for a switched-off account. Still a final answer, so Oura
  // neither retries nor drops the subscription, and the connection stays for when it is switched on.
  const account = await deps.repo.getUserById(userId)
  if (!account?.isActive) return { result: 'ignored', reason: 'the account is switched off' }
  // #2861: the Devices status says when the feed last spoke, whatever the event turns out to be.
  await stampOuraWebhook(deps.repo, userId)

  if (event.event_type === 'delete') {
    if (!OURA_DELETE_TYPES.includes(event.data_type)) return { result: 'ignored', reason: `delete of ${event.data_type} is not tracked` }
    // #3087: a workout deleted in the Oura app stops counting in the energy budget. Kept and marked.
    if (event.data_type === 'workout') return { result: 'deleted', rows: await deps.repo.tombstoneOuraWorkouts(userId, [event.object_id]) }
    // #3153: a session deleted in the Oura app leaves the day timeline. Kept and marked.
    if (event.data_type === 'session') return { result: 'deleted', rows: await deps.repo.tombstoneOuraSessions(userId, [event.object_id]) }
    // #3898: a tag or rest period deleted in the Oura app. Kept and marked.
    if (event.data_type === 'enhanced_tag' || event.data_type === 'tag') {
      return { result: 'deleted', rows: await deps.repo.tombstoneSourceDayTags(userId, OURA_ENTRY_SOURCE, [ouraTagRecordId(event.data_type, event.object_id)]) }
    }
    if (event.data_type === 'rest_mode_period') return { result: 'deleted', rows: await deps.repo.tombstoneSourceRestPeriods(userId, OURA_ENTRY_SOURCE, [event.object_id]) }
    if (event.data_type === 'sleep') {
      let overnightHrv = true
      const rows = await withNightRescore(deps.rescore, userId, async () => {
        const n = await deps.repo.tombstoneOuraCloudSleep(userId, [event.object_id])
        // #3080: the day's HRV and resting HR follow its main period, which may have been this one.
        await deps.repo.syncOuraMainSleepBodyMetrics(userId, { days: [], ouraIds: [event.object_id] }, { overnightHrv })
        return n
      }, undefined, async () => { overnightHrv = await deps.repo.fillOvernightHrv(userId) }) // #3374
      return { result: 'deleted', rows }
    }
    // A type in OURA_DELETE_TYPES with no branch here: never fall through to another type's
    // tombstone, which would mark a row by an id that names something else (#3153).
    reportOuraCloudIssue(`webhook-delete:unhandled-${event.data_type}`, `a ${event.data_type} delete has no tombstone branch; ignored`, { userId })
    return { result: 'ignored', reason: `delete of ${event.data_type} has no tombstone` }
  }

  // Oura answers 401 for a type the user did not share, which would read as `reauth` (#2974).
  const granted = await getOuraGrantedScopes(deps.repo, userId)
  if (!isOuraTypeShared(granted, event.data_type)) return { result: 'ignored', reason: `${event.data_type} is not shared` }

  let token: string | null = null
  try {
    token = await getOuraAccessToken(deps.repo, deps.config, userId)
    if (!token) {
      // #3795 item 5: the account is ours (the lookup above found it), so a null here is stored tokens
      // that no longer open, as after `OURA_TOKEN_KEY` changes. Every event would be lost in silence.
      // (A row gone since the lookup is a disconnect racing this event, and not reported.)
      if (await deps.repo.getOuraCloudTokens(userId)) reportOuraCloudIssue('webhook:tokens-undecryptable', 'the stored Oura tokens do not decrypt under the current key; events are being dropped until the user connects again', { userId })
      return { result: 'unknown_user' }
    }
    const read = await fetchOuraDocument(token, event.data_type, event.object_id, { timeoutMs: WEBHOOK_DOCUMENT_TIMEOUT_MS })
    if (!read.doc) {
      if (read.missing === 'not_found') return { result: 'not_found' }
      // A field changed at Oura (as in #3033): a retry would get the same document. The type only, never the body.
      reportOuraCloudIssue(`webhook:parse-failed:${event.data_type}`, `a ${event.data_type} document did not match the spec's model and was not stored`, { userId })
      return { result: 'invalid_document' }
    }
    const doc = read.doc
    const counts = await writeOuraCloudData(deps.repo, userId, mapOuraDocuments([doc], account.timezone ?? DEFAULT_TZ), deps.rescore, deps.stillRhr)
    // #3898: the person's own entries are not data from the ring, and finish no walking-plan day.
    if (!isOuraEntryType(event.data_type)) {
      await stampOuraData(deps.repo, userId)
      deps.afterWrite?.(userId)
    }
    if (HEART_RATE_TRIGGERS.has(event.data_type)) {
      if (isOuraTypeShared(granted, 'heartrate')) (deps.heartRate ?? (u => startOuraCloudHeartRateCatchUp(deps, u)))(userId)
      // The user's choice on Oura's consent page, not a failure: logged, never reported (as the backfill does).
      else console.info('[oura] heart-rate catch-up skipped: the user did not share heart rate')
    }
    if (RING_BATTERY_TRIGGERS.has(event.data_type) && isOuraTypeShared(granted, 'ring_battery')) {
      (deps.ringBattery ?? (u => startOuraCloudRingBatteryCatchUp(deps, u)))(userId)
    }
    return { result: 'written', counts }
  } catch (err) {
    if (err instanceof OuraReauthRequiredError) return { result: 'reauth' }
    if (err instanceof OuraUnauthorizedError && token) return afterRefusal(await confirmOuraTokenRefused(deps.repo, deps.config, userId, token))
    if (err instanceof OuraForbiddenError) return { result: 'forbidden' }
    throw err
  }
}

/**
 * #3204: a 401 on a type the grant covers, once `confirmOuraTokenRefused` has said what it meant. A
 * fresh token stored now is worth Oura's retry, which reads the document with it.
 */
function afterRefusal(verdict: OuraRefusalVerdict): OuraWebhookOutcome {
  if (verdict === 'type_refused') return { result: 'forbidden' }
  if (verdict === 'refreshed') throw new OuraUnavailableError('Oura refused an access token that a refresh has replaced; retry')
  return { result: 'reauth' }
}

/** True for a failure worth Oura's retry (Oura unreachable, slow or rate limiting us); the route answers 503. */
export function isRetryableOuraError(err: unknown): boolean {
  return err instanceof OuraUnavailableError
}

// ── Heart rate ────────────────────────────────────────────────────────────────────────────────
//
// Oura has no heart-rate webhook (spec `ExtApiV2DataType`), so without this `oura_heartrate` would
// stop at the connect backfill. A sleep, daily activity or workout event means the ring has synced,
// so each one also reads the series from the newest `oura_cloud` point to now. It runs after the
// answer, never inside it: Oura wants the event answered within 10 s and a heart-rate read is
// another request set. Each read starts `HEART_RATE_OVERLAP_MS` behind that point (#3078). One sync fans out into several of these events, so a user's catch-up runs
// at most once per `HEART_RATE_MIN_INTERVAL_MS` in this process.

/** The events that start a heart-rate catch-up. */
export const HEART_RATE_TRIGGERS: ReadonlySet<string> = new Set(['sleep', 'daily_activity', 'workout'])
/** The furthest back one catch-up reads; the connect backfill and the agent job cover older gaps. */
export const HEART_RATE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000
export const HEART_RATE_MIN_INTERVAL_MS = 5 * 60 * 1000
/**
 * A catch-up over at least this long that Oura answers with no heart rate is reported (#2982). A
 * shorter one can be empty for real: the user's previous sync landed minutes ago.
 */
export const HEART_RATE_EMPTY_REPORT_MS = 60 * 60 * 1000
/**
 * How far behind the newest stored `oura_cloud` point each catch-up starts (#3078). Oura uploads in
 * batches, often hours late, and a batch can carry points stamped earlier than one already stored
 * (an awake burst lands after the sleep that followed it); a read starting at the newest point skips
 * those for good. Re-reading the overlap costs one larger page and the upsert is idempotent.
 */
export const HEART_RATE_OVERLAP_MS = 6 * 60 * 60 * 1000

export type OuraHeartRateReader = Pick<WorkoutRepository, 'getLatestOuraCloudHeartrateAt' | 'getUserById'>

/**
 * Reads the user's heart rate from `HEART_RATE_OVERLAP_MS` behind the newest stored `oura_cloud` point
 * (at most a week back) to now, and writes it through `upsertOuraCloudHeartrate` with the user's
 * timezone. When points were new or changed, the completed workouts they overlap are re-attributed
 * (`deps.workoutHr`, #3078); a failure there is reported and does not fail the read. Returns points
 * written (offered after the device-row cover filter), or `null` when the user has no usable connection.
 *
 * A read that lands nothing is reported, never silent (#2982: no Oura heart rate had landed and
 * nothing said why): an empty answer over an hour or more, rows that failed the spec's shape, and
 * rows that were read but none written. Reports carry counts and durations, never a reading.
 */
export async function catchUpOuraCloudHeartRate(
  deps: Pick<OuraWebhookDeps, 'repo' | 'config' | 'workoutHr' | 'stillRhr'>, userId: string, now = Date.now(),
): Promise<number | null> {
  const token = await getOuraAccessToken(deps.repo, deps.config, userId)
  if (!token) return null
  const floor = new Date(now - HEART_RATE_LOOKBACK_MS)
  const newest = await deps.repo.getLatestOuraCloudHeartrateAt(userId, floor)
  const user = await deps.repo.getUserById(userId)
  const tz = user?.timezone ?? DEFAULT_TZ
  // An overlap behind the newest point, never past the floor: re-reading stored points is an
  // idempotent upsert, and a start at (or after) the newest point drops a batch Oura stamped earlier.
  const from = newest ? new Date(Math.max(floor.getTime(), newest.getTime() - HEART_RATE_OVERLAP_MS)) : floor
  let got: Awaited<ReturnType<typeof fetchOuraHeartRate>>
  try {
    got = await fetchOuraHeartRate(token, from, new Date(now))
  } catch (err) {
    // #3204: a dead grant is recorded. The read stays refused either way; the next event reads again.
    // A check that fails is reported on its own, and the refusal is still what this read ends in.
    if (err instanceof OuraUnauthorizedError) {
      await confirmOuraTokenRefused(deps.repo, deps.config, userId, token).catch((checkErr: unknown) =>
        reportOuraCloudIssue('webhook-heartrate:refusal-check', checkErr instanceof Error ? checkErr.message : 'unknown', { userId }))
    }
    throw err
  }
  const points = mapHeartRateRows(got.rows)
  const write = points.length === 0
    ? { offered: 0, changed: 0, changedFrom: null, changedTo: null }
    : await deps.repo.upsertOuraCloudHeartrate(userId, points, tz)
  const written = write.offered
  if (written > 0) await stampOuraData(deps.repo, userId)
  await reattributeAfterHeartRate(deps.workoutHr, userId, write, tz, 'webhook-heartrate:workouts')
  await refreshStillRhrAfterHeartRate(deps.stillRhr, userId, write, tz)
  // The span with nothing stored yet: what an empty answer says Oura is missing.
  const unseenFrom = newest ?? floor
  const hours = Math.round((now - unseenFrom.getTime()) / 3_600_000)
  // Every read says what happened to it, so a partial loss to the device-row cover filter (plausible
  // points not written) shows in the logs too, not only a total one.
  console.info(`[oura] heart-rate catch-up from ${from.toISOString()}: ${got.rows.length} read, ${points.length} plausible, ${written} written (${write.changed} new or changed), ${points.length - written} covered by device rows`)
  if (got.dropped > 0) {
    reportOuraCloudIssue('webhook-heartrate:dropped', `${got.dropped} of ${got.rows.length + got.dropped} rows did not match the spec`, { userId })
  }
  if (got.rows.length === 0 && got.dropped === 0 && now - unseenFrom.getTime() >= HEART_RATE_EMPTY_REPORT_MS) {
    reportOuraCloudIssue('webhook-heartrate:empty', `Oura answered no heart rate for the last ${hours} h (${newest ? 'after a stored point' : 'none stored this week'})`, { userId })
  } else if (got.rows.length > 0 && written === 0) {
    reportOuraCloudIssue('webhook-heartrate:none-written', `${got.rows.length} rows read, ${points.length} plausible, 0 written (all covered by device rows or implausible)`, { userId })
  }
  return written
}

const heartRateLastRun = new Map<string, number>()

/** Starts `catchUpOuraCloudHeartRate` in the background, throttled per user. Never throws. */
export function startOuraCloudHeartRateCatchUp(deps: Pick<OuraWebhookDeps, 'repo' | 'config' | 'workoutHr' | 'stillRhr'>, userId: string, now = Date.now()): void {
  const last = heartRateLastRun.get(userId)
  if (last !== undefined && now - last < HEART_RATE_MIN_INTERVAL_MS) return
  heartRateLastRun.set(userId, now)
  catchUpOuraCloudHeartRate(deps, userId, now).catch(err => {
    // A refusal is final for this read, but it is why no heart rate lands, so it is reported (#2982).
    const refused = err instanceof OuraUnauthorizedError ? `Oura answered ${describeRefusal(401, err.reason)}`
      : err instanceof OuraForbiddenError ? `Oura answered ${describeRefusal(403, err.reason)}`
      : err instanceof OuraReauthRequiredError ? 'the connection needs the user to connect again'
      : null
    if (refused) {
      console.warn(`[oura] heart-rate catch-up refused: ${refused}`)
      reportOuraCloudIssue('webhook-heartrate:refused', `the heart-rate read was refused: ${refused}`, { userId })
      return
    }
    const message = err instanceof Error ? err.message : 'unknown'
    logWarn('[oura] heart-rate catch-up failed:', err)
    reportOuraCloudIssue('webhook-heartrate:failed', message, { userId })
  })
}

/** Test seam: forget the per-user throttle. */
export function resetOuraCloudHeartRateThrottle(): void {
  heartRateLastRun.clear()
}

// ── The ring's battery (#3069) ────────────────────────────────────────────────────────────────
// Oura has no battery webhook either. The ring's battery reaches Oura with the same sync that
// brings a sleep, daily activity or workout, so those events also read `ring_battery_level` from
// the newest `oura_cloud` reading to now, after the answer and at most once per interval per user.
// The readings go beside the Bluetooth polls in `oura_ble_battery_poll`, source `oura_cloud`.

/** The events that start a ring-battery read: the same ones that start the heart-rate catch-up. */
export const RING_BATTERY_TRIGGERS: ReadonlySet<string> = HEART_RATE_TRIGGERS
/** The furthest back one read goes; the connect backfill reads further. */
export const RING_BATTERY_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000
export const RING_BATTERY_MIN_INTERVAL_MS = 5 * 60 * 1000
export { RING_BATTERY_REFUSED_BACKOFF_MS } from './ring-battery-backoff'
/** Oura uploads in batches, so each read starts behind the newest stored reading, as the heart-rate one does. */
export const RING_BATTERY_OVERLAP_MS = HEART_RATE_OVERLAP_MS

/**
 * Reads the ring's battery from `RING_BATTERY_OVERLAP_MS` behind the newest stored `oura_cloud`
 * reading (at most a week back) to now and stores it. Returns rows inserted, or `null` when the user
 * has no usable connection. Reports carry counts, never a reading.
 */
export async function catchUpOuraCloudRingBattery(
  deps: Pick<OuraWebhookDeps, 'repo' | 'config'>, userId: string, now = Date.now(),
): Promise<number | null> {
  const token = await getOuraAccessToken(deps.repo, deps.config, userId)
  if (!token) return null
  const floor = new Date(now - RING_BATTERY_LOOKBACK_MS)
  const newest = await deps.repo.getLatestOuraCloudBatteryAt(userId, floor)
  const from = newest ? new Date(Math.max(floor.getTime(), newest.getTime() - RING_BATTERY_OVERLAP_MS)) : floor
  let got: Awaited<ReturnType<typeof fetchOuraRingBattery>>
  try {
    got = await fetchOuraRingBattery(token, from, new Date(now))
  } catch (err) {
    if (err instanceof OuraUnauthorizedError) {
      await confirmOuraTokenRefused(deps.repo, deps.config, userId, token).catch((checkErr: unknown) =>
        reportOuraCloudIssue('webhook-ring-battery:refusal-check', checkErr instanceof Error ? checkErr.message : 'unknown', { userId }))
    }
    throw err
  }
  const inserted = await deps.repo.insertOuraCloudBatteryReadings(userId, mapRingBatteryRows(got.rows))
  console.info(`[oura] ring-battery read from ${from.toISOString()}: ${got.rows.length} read, ${inserted} new`)
  if (got.dropped > 0) {
    reportOuraCloudIssue('webhook-ring-battery:dropped', `${got.dropped} of ${got.rows.length + got.dropped} rows did not match the spec`, { userId })
  }
  return inserted
}

const ringBatteryLastRun = new Map<string, number>()
// A persistent refusal (`OURA_SCOPE_FOR.ring_battery`, `ring_configuration`) would
// otherwise re-run on every sync past the 5-minute throttle and report each time, so it backs off
// (`ring-battery-backoff.ts`); connecting again or refreshing the token clears it.

/** Starts `catchUpOuraCloudRingBattery` in the background, throttled per user. Never throws. */
export function startOuraCloudRingBatteryCatchUp(deps: Pick<OuraWebhookDeps, 'repo' | 'config'>, userId: string, now = Date.now()): void {
  const last = ringBatteryLastRun.get(userId)
  if (last !== undefined && now - last < RING_BATTERY_MIN_INTERVAL_MS) return
  if (isRingBatteryBackedOff(userId, now)) return
  ringBatteryLastRun.set(userId, now)
  catchUpOuraCloudRingBattery(deps, userId, now).catch(err => {
    // A refusal of this read (`OURA_SCOPE_FOR.ring_battery`) is reported, never silent.
    const refused = err instanceof OuraUnauthorizedError ? `Oura answered ${describeRefusal(401, err.reason)}`
      : err instanceof OuraForbiddenError ? `Oura answered ${describeRefusal(403, err.reason)}`
      : err instanceof OuraReauthRequiredError ? 'the connection needs the user to connect again'
      : null
    if (refused) {
      markRingBatteryRefused(userId, now)
      console.warn(`[oura] ring-battery read refused: ${refused}`)
      reportOuraCloudIssue('webhook-ring-battery:refused', `the ring-battery read was refused: ${refused}`, { userId })
      return
    }
    const message = err instanceof Error ? err.message : 'unknown'
    logWarn('[oura] ring-battery read failed:', err)
    reportOuraCloudIssue('webhook-ring-battery:failed', message, { userId })
  })
}

/** Test seam: forget the per-user throttle. */
export function resetOuraCloudRingBatteryThrottle(): void {
  ringBatteryLastRun.clear()
  resetRingBatteryBackoff()
}
