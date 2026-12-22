import { getPool, ensureSchema } from '@/lib/data/postgres/client'
import { logWarn } from '@/lib/observability/log-error'

// Two-tier rate limiter. The in-memory map is a synchronous L1 fast path so
// the public API stays `(key, limit, windowMs) => boolean`; the rate_limits
// Postgres table (migration 104) is the authoritative shared store — its
// count is written back into the L1 entry after each background flush, so a
// count built up on another replica (or before a deploy restart) starts
// denying from the next call. Accepted lag: a cold replica can let a few
// requests through before the first DB round-trip lands. If the DB is
// unreachable the limiter degrades to today's memory-only behaviour.
//
// Also accepted, and decided rather than overlooked (LB-170): the flush runs after the response and
// nothing awaits it, so a deploy that replaces the container mid-flush drops that increment. There is
// no shutdown hook to drain it from (no SIGTERM handler, no lifecycle layer — docs/module-map.md §0),
// and a rate-limit count off by the few in-flight requests of one deploy is the same class as the lag
// above. Tests drain with `_awaitRateLimitFlushes()`; do not drain in the shared test setup (LB-168).

interface Entry { count: number; resetAt: number }

const store = new Map<string, Entry>()
let lastPruneTime = Date.now()
let lastDbPrune = 0
let dbDisabledUntil = 0

const pendingIncrements = new Map<string, number>()
const keysInFlight = new Set<string>()
const inFlightFlushes = new Set<Promise<void>>()

const UPSERT_SQL = `
  INSERT INTO rate_limits (key, count, window_start)
  VALUES ($1, GREATEST($2::int, 0), now())
  ON CONFLICT (key) DO UPDATE SET
    count = CASE
      WHEN rate_limits.window_start <= now() - make_interval(secs => $3::double precision)
      THEN GREATEST($2::int, 0)
      ELSE GREATEST(rate_limits.count + $2::int, 0)
    END,
    window_start = CASE
      WHEN rate_limits.window_start <= now() - make_interval(secs => $3::double precision)
      THEN now()
      ELSE rate_limits.window_start
    END
  RETURNING count, (extract(epoch FROM window_start) * 1000)::bigint AS window_start_ms
`

function pruneExpired() {
  const now = Date.now()
  if (now - lastPruneTime < 5 * 60 * 1000) return
  for (const [key, entry] of store.entries()) {
    if (entry.resetAt < now) store.delete(key)
  }
  lastPruneTime = now
}

async function flushKey(key: string, increments: number, windowMs: number): Promise<void> {
  await ensureSchema()
  const { rows } = await getPool().query(UPSERT_SQL, [key, increments, windowMs / 1000])
  const dbCount = Number(rows[0].count)
  const windowStartMs = Number(rows[0].window_start_ms)
  const entry = store.get(key)
  if (entry) {
    // DB is authoritative; never lower below local (unflushed local increments).
    // What the database holds plus what is not flushed yet (an increment, or a refund, #4192): a flush that was in
    // flight when a refund was made returns a count that still carries the refunded attempt.
    entry.count = Math.max(entry.count, dbCount + (pendingIncrements.get(key) ?? 0))
    entry.resetAt = windowStartMs + windowMs
  }
  const now = Date.now()
  if (now - lastDbPrune > 60 * 60 * 1000) {
    lastDbPrune = now
    getPool().query(`DELETE FROM rate_limits WHERE window_start < now() - interval '2 days'`).catch(() => {})
  }
}

function scheduleFlush(key: string, windowMs: number, delta = 1): void {
  if (Date.now() < dbDisabledUntil) return
  const net = (pendingIncrements.get(key) ?? 0) + delta
  // An increment and a refund that net out leave nothing to flush; do not keep a zero entry around.
  if (net === 0) pendingIncrements.delete(key)
  else pendingIncrements.set(key, net)
  if (keysInFlight.has(key)) return
  keysInFlight.add(key)
  const p = (async () => {
    try {
      while ((pendingIncrements.get(key) ?? 0) !== 0) {
        const n = pendingIncrements.get(key)!
        pendingIncrements.delete(key)
        await flushKey(key, n, windowMs)
      }
    } catch (err) {
      // DB unreachable — degrade to memory-only for 30s to avoid hammering.
      dbDisabledUntil = Date.now() + 30_000
      logWarn('[rate-limit] shared store unavailable, memory-only:', err)
    } finally {
      keysInFlight.delete(key)
    }
  })()
  inFlightFlushes.add(p)
  p.finally(() => inFlightFlushes.delete(p))
}

/**
 * Returns true if the request is allowed, false if rate-limited.
 * @param key    Unique key (e.g. "register:1.2.3.4" or "login:user@email.com")
 * @param limit  Max attempts allowed within the window
 * @param windowMs  Window duration in milliseconds
 * @param opts.memoryOnly  Count in this process only, with no write to `rate_limits`. For a limit that
 *   every request passes (`lib/api/read-limit.ts`), where a shared write per request would itself load
 *   the small pool the limit protects.
 */
export function rateLimit(key: string, limit: number, windowMs: number, opts?: { memoryOnly?: boolean }): boolean {
  pruneExpired()
  const now = Date.now()
  let entry = store.get(key)
  if (!entry || now > entry.resetAt) {
    if (entry) store.delete(key)
    entry = { count: 0, resetAt: now + windowMs }
    store.set(key, entry)
  }
  if (entry.count >= limit) return false
  entry.count++
  if (!opts?.memoryOnly) scheduleFlush(key, windowMs)
  return true
}

/**
 * Whether `rateLimit` would allow another attempt for this key right now, without spending one. Lets a caller
 * refuse before doing expensive work (holding a pool connection) once a separate cap is already reached.
 */
export function peekRateLimit(key: string, limit: number): boolean {
  const entry = store.get(key)
  if (!entry || Date.now() > entry.resetAt) return true
  return entry.count < limit
}

/**
 * Whole seconds until the window for this key ends and a slot frees (at least 1), for a 429's
 * `Retry-After`. Read-only: it spends and counts nothing. A key the limiter holds no entry for gets
 * the whole window, the longest it can be.
 */
export function rateLimitRetryAfterSeconds(key: string, windowMs: number): number {
  const entry = store.get(key)
  const left = entry && entry.resetAt >= Date.now() ? entry.resetAt - Date.now() : windowMs
  return Math.max(1, Math.ceil(Math.min(left, windowMs) / 1000))
}

/**
 * Gives back one attempt `rateLimit` allowed for this key in the current window: a request that was refused
 * for a reason that is not the person's doing (a busy 409, #4192) must not spend one of their few attempts.
 * Never lowers a count below zero, and does nothing once the window has ended.
 */
export function refundRateLimit(key: string, windowMs: number, opts?: { memoryOnly?: boolean }): void {
  const entry = store.get(key)
  if (!entry || Date.now() > entry.resetAt || entry.count <= 0) return
  entry.count--
  if (!opts?.memoryOnly) scheduleFlush(key, windowMs, -1)
}

/**
 * Resolves once every increment scheduled before the call has reached `rate_limits`. A snapshot,
 * not a drain: flushes started afterwards are not waited for, so a busy server cannot hold the
 * caller. Account deletion (#2120) awaits it so its own request's key lands before the purge that
 * removes the user's keys, rather than after it.
 */
export async function settleRateLimitFlushes(): Promise<void> {
  await Promise.all([...inFlightFlushes])
}

// ── Test hooks ────────────────────────────────────────────────────────────
export async function _awaitRateLimitFlushes(): Promise<void> {
  while (inFlightFlushes.size > 0) await Promise.all([...inFlightFlushes])
}

export function _pendingIncrementKeys(): string[] {
  return [...pendingIncrements.keys()]
}

export function _resetRateLimitL1(): void {
  store.clear()
  pendingIncrements.clear()
  dbDisabledUntil = 0
  lastDbPrune = 0
}
