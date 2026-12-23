/**
 * #4631 — at most {@link AI_DAILY_CALL_LIMIT} model requests a day for one account, and one alert to
 * the owner at {@link AI_DAILY_ALERT_AT}. Every key draws on one prepaid balance, and the per-minute
 * and per-hour route limits still allow one account several thousand requests a day.
 *
 * Called from the places a request leaves the app: `withAiLogging` and `loggedStreamText`
 * (`instrument.ts`) and the image tool (`lib/exercise-image-gen.ts`). A route does not call it, so a
 * new AI feature cannot forget it. The one route that reserves for itself is the Coach, beside its
 * other reads, so that a turn started at the limit is refused before the reply opens; it hands the
 * reservation to `loggedStreamText`.
 *
 * **It counts requests, not features**: a retry is one, and so is each step of a Coach turn. A request
 * is reserved BEFORE it is sent, in one atomic statement on `rate_limits` (no new table), so it holds
 * across restarts and server copies and two requests at once cannot both take the last place. A
 * request the provider answered with an HTTP error, or that never connected, is given back: neither
 * is billed.
 *
 * **A day is the account's local day** (`todayInTz` with the account's own timezone). The account
 * sets that zone, so a second count runs on the UTC date, capped at {@link AI_UTC_DAY_CALL_LIMIT}
 * (#5034). Both are taken in one statement, the local day's row first.
 *
 * **When the count cannot be read it fails open, within a bound**: this process counts on its own,
 * from the last count the database gave it, and still refuses at the limit. A short database problem
 * must not switch every AI feature off, and it cannot open an unlimited run either. What was counted
 * here is added to the database with the next request that reaches it, **only when the failed write
 * certainly did not happen**: a slow statement is waited for, so it lands once. Where that cannot be
 * known (the connection dropped under a statement) the count is left out, so it errs low by at most
 * that request and whatever it was carrying, and nobody is refused early.
 */
import { APICallError } from 'ai'
import { trackPendingWrite } from '@/lib/observability/pending-writes'
import { todayInTz, DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { AI_DAILY_LIMIT_MESSAGE } from '@/lib/ai-paused-notice'

export const AI_DAILY_CALL_LIMIT = 400
/**
 * One UTC day covers the end of one local day and the start of the next, so someone who never changes
 * zone can honestly make two local days' worth inside it. Twice the daily limit, so they never meet
 * this one first.
 */
export const AI_UTC_DAY_CALL_LIMIT = 2 * AI_DAILY_CALL_LIMIT
export const AI_DAILY_ALERT_AT = 200
export const AI_DAILY_ALERT_PREFIX = 'ai_daily_calls_high'

/** A database that does not answer must not hold up a model call. */
const STORE_TIMEOUT_MS = 2_000

export class AiDailyLimitError extends Error {
  constructor() {
    super(AI_DAILY_LIMIT_MESSAGE)
    this.name = 'AiDailyLimitError'
  }
}

/** By name, not `instanceof`, so a test that reloads modules still reads it. */
export function isAiDailyLimit(err: unknown): boolean {
  return err instanceof Error && err.name === 'AiDailyLimitError'
}

/**
 * A request the provider answered with an HTTP error, or that never connected, is not billed. The one
 * rule for every path: the AI SDK throws `APICallError`, `@google/genai` (the picture tool) throws
 * `ApiError` with a `status`, or `fetch`'s own "fetch failed" with the connection error as its cause.
 */
export function isUnbilledAiFailure(err: unknown): boolean {
  if (APICallError.isInstance(err)) {
    if (err.statusCode != null) return err.statusCode >= 400
    return err.message.startsWith('Cannot connect to API')
  }
  if (!(err instanceof Error)) return false
  const status = (err as { status?: unknown }).status
  if (err.name === 'ApiError' && typeof status === 'number') return status >= 400
  return err instanceof TypeError && err.message === 'fetch failed' && err.cause != null
}

/** One counted request, to give back if it turns out not to be billed. */
export interface AiCallReservation {
  readonly key: string
  readonly utcKey: string
}

interface Tally {
  date: string
  /** The last count the database answered, plus what this process has counted since. */
  count: number
  /** Counted here and not yet in the database. */
  unsaved: number
}

const tallies = new Map<string, Tally>()
const zones = new Map<string, string>()
const alerted = new Set<string>()
/** Claimed, not stored, and the claim could not be taken back: still this process's to store. */
const owed = new Set<string>()

/** Every account id is a uuid. Anything else is no account here, and is counted in this process only. */
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** No answer in time. The statement may still land, so its own answer is kept to ask later. */
class LateAnswer extends Error {
  constructor(readonly answer: Promise<unknown>) {
    super('the AI call count did not answer')
  }
}

const NOT_CONNECTED_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'])
const NOT_CONNECTED_MESSAGES = new Set([
  'no database',
  'timeout exceeded when trying to connect',
  'Connection terminated due to connection timeout',
])

/** Runs `again` if, and only once, a failed write is known not to have happened. */
function ifNotStored(err: unknown, again: () => void): void {
  if (err instanceof LateAnswer) {
    void err.answer.catch(late => ifNotStored(late, again))
    return
  }
  const e = err as { code?: unknown; severity?: unknown; message?: unknown } | null
  if (
    // The server answered that the statement failed, or it was never sent.
    e?.severity === 'ERROR' ||
    NOT_CONNECTED_CODES.has(String(e?.code)) ||
    NOT_CONNECTED_MESSAGES.has(String(e?.message))
  ) again()
}

async function query(sql: string, params: unknown[]): Promise<Record<string, unknown>[]> {
  if (!process.env.DATABASE_URL) throw new Error('no database')
  const { getPool } = await import('@/lib/data/postgres/client')
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const answer = getPool().query(sql, params)
    answer.catch(() => {})
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new LateAnswer(answer)), STORE_TIMEOUT_MS)
    })
    return (await Promise.race([answer, late])).rows
  } finally {
    clearTimeout(timer)
  }
}

async function localDay(userId: string): Promise<string> {
  if (!ACCOUNT_ID.test(userId)) return todayInTz(DEFAULT_TZ)
  try {
    const [row] = await query('SELECT timezone FROM users WHERE id = $1', [userId])
    if (typeof row?.timezone === 'string') zones.set(userId, row.timezone)
  } catch {
    // the last zone read for this account, or the app's default
  }
  try {
    return todayInTz(zones.get(userId) ?? DEFAULT_TZ)
  } catch {
    return todayInTz(DEFAULT_TZ)
  }
}

const keyFor = (userId: string, date: string) => `ai-day:${userId}:${date}`

const utcKeyFor = (userId: string, date: string) => `ai-utc:${userId}:${date}`

function tallyFor(key: string, date: string): Tally {
  let tally = tallies.get(key)
  if (!tally) {
    // One entry per account and count: a new day drops the old one.
    const account = key.slice(0, key.lastIndexOf(':') + 1)
    for (const [k, t] of tallies) if (k.startsWith(account) && t.date !== date) tallies.delete(k)
    tally = { date, count: 0, unsaved: 0 }
    tallies.set(key, tally)
  }
  return tally
}

/**
 * Both counts in one statement, so the local day's row is always locked before the UTC one. The UTC
 * row is read before the local day is taken, so a refusal counts nothing; only two requests arriving
 * together at the UTC ceiling can leave the local count one high.
 */
const TAKE_BOTH = `
  WITH full_utc AS (
    SELECT EXISTS (SELECT 1 FROM rate_limits WHERE key = $4 AND count + $6::int >= $5::int) AS is_full
  ), day AS (
    INSERT INTO rate_limits (key, count, window_start)
    SELECT $1, 1 + $3::int, now() FROM full_utc WHERE NOT is_full
    ON CONFLICT (key) DO UPDATE SET count = rate_limits.count + 1 + $3::int
    WHERE rate_limits.count + $3::int < $2::int
    RETURNING count
  ), utc AS (
    INSERT INTO rate_limits (key, count, window_start)
    SELECT $4, 1 + $6::int, now() FROM day
    ON CONFLICT (key) DO UPDATE SET count = rate_limits.count + 1 + $6::int
    WHERE rate_limits.count + $6::int < $5::int
    RETURNING count
  )
  SELECT (SELECT count FROM day) AS day, (SELECT count FROM utc) AS utc, is_full FROM full_utc`

/** Counts one request that is about to be sent. Throws {@link AiDailyLimitError} at the limit. */
export async function reserveAiCall(userId: string): Promise<AiCallReservation> {
  const date = await localDay(userId)
  const utcDate = todayInTz('UTC')
  const reservation = { key: keyFor(userId, date), utcKey: utcKeyFor(userId, utcDate) }
  const tally = tallyFor(reservation.key, date)
  const utc = tallyFor(reservation.utcKey, utcDate)
  const full = () => tally.count >= AI_DAILY_CALL_LIMIT || utc.count >= AI_UTC_DAY_CALL_LIMIT
  if (!ACCOUNT_ID.test(userId)) {
    if (full()) throw new AiDailyLimitError()
    tally.count++
    utc.count++
    return reservation
  }
  const carried = tally.unsaved
  const utcCarried = utc.unsaved
  tally.unsaved = 0
  utc.unsaved = 0
  let row: Record<string, unknown>
  try {
    ;[row] = await query(TAKE_BOTH, [
      reservation.key, AI_DAILY_CALL_LIMIT, carried,
      reservation.utcKey, AI_UTC_DAY_CALL_LIMIT, utcCarried,
    ])
  } catch (err) {
    if (full()) {
      ifNotStored(err, () => { tally.unsaved += carried; utc.unsaved += utcCarried })
      throw new AiDailyLimitError()
    }
    tally.count++
    utc.count++
    ifNotStored(err, () => { tally.unsaved += 1 + carried; utc.unsaved += 1 + utcCarried })
    return reservation
  }
  if (row.day == null || row.utc == null) {
    if (row.is_full || row.day != null) utc.count = AI_UTC_DAY_CALL_LIMIT
    else tally.count = AI_DAILY_CALL_LIMIT
    throw new AiDailyLimitError()
  }
  tally.count = Number(row.day)
  utc.count = Number(row.utc)
  if (tally.count >= AI_DAILY_ALERT_AT) await alertOnce(userId, date, tally.count)
  return reservation
}

/**
 * Gives a reserved request back to both counts: it was not billed. Never throws. One statement a
 * row: a single UPDATE of the pair locks them in the order they are stored, which can be the reverse
 * of `TAKE_BOTH`'s, and the two then deadlock.
 */
export async function releaseAiCall({ key, utcKey }: AiCallReservation): Promise<void> {
  const held = [key, utcKey].map(k => [k, tallies.get(k)] as const)
  for (const [, tally] of held) if (tally && tally.count > 0) tally.count--
  if (!ACCOUNT_ID.test(key.split(':')[1])) return
  for (const [k, tally] of held) {
    try {
      await query('UPDATE rate_limits SET count = GREATEST(count - 1, 0) WHERE key = $1', [k])
    } catch (err) {
      ifNotStored(err, () => { if (tally) tally.unsaved-- })
    }
  }
}

/**
 * One row in `error_events` under the OWNER's id, the way a billing refusal reaches them
 * (`provider-paused.ts`). The account id and the count, never anything it asked. The second
 * `rate_limits` key makes it once per account per day across restarts and server copies. It claims
 * the alert, so it is taken back when the row cannot be stored, and the next call tries again.
 */
async function alertOnce(userId: string, date: string, count: number): Promise<void> {
  const key = `ai-day-alert:${userId}:${date}`
  if (alerted.has(key)) return
  try {
    if (!owed.has(key)) {
      const rows = await query(
        'INSERT INTO rate_limits (key, count, window_start) VALUES ($1, 1, now()) ON CONFLICT (key) DO NOTHING RETURNING key',
        [key],
      )
      if (rows.length === 0) {
        alerted.add(key)
        return
      }
    }
    alerted.add(key)
    trackPendingWrite(storeAlert(userId, date, count).then(
      () => { owed.delete(key) },
      async () => {
        alerted.delete(key)
        try {
          await query('DELETE FROM rate_limits WHERE key = $1', [key])
          owed.delete(key)
        } catch {
          owed.add(key)
        }
      },
    ))
  } catch (err) {
    // Tried again on the account's next call. A claim that lands late is this process's to store.
    if (err instanceof LateAnswer) {
      err.answer.then(
        answer => { if ((answer as { rows: unknown[] }).rows.length > 0) owed.add(key) },
        () => {},
      )
    }
  }
}

async function storeAlert(userId: string, date: string, count: number): Promise<void> {
  const [{ getRepositoryAsync }, { resolveClaudeRoOwner }] = await Promise.all([
    import('@/lib/data'),
    import('@/lib/data/postgres/claude-ro-owner'),
  ])
  const repo = await getRepositoryAsync()
  await repo.insertErrorEvent({
    userId: resolveClaudeRoOwner()?.owner ?? null,
    source: 'server',
    message: `${AI_DAILY_ALERT_PREFIX}: account ${userId} has made ${count} AI model calls on ${date} (limit ${AI_DAILY_CALL_LIMIT})`,
    stack: null,
    url: 'ai-daily-limit',
  })
}

/** Test seam: forget what this process holds, as a restart would. */
export function resetAiDailyLimitForTests(): void {
  tallies.clear()
  zones.clear()
  alerted.clear()
  owed.clear()
}
