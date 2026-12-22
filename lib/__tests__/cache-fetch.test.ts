import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cachedFetch, cachedFetchToday, readTodayCacheSync, invalidateCache, isBodyMetadataFresh, isWorkoutDataToday, subscribeToInvalidation, setCacheTimezone } from '../sqlite/cache'
import { todayInTz } from '@trainingai/shared/date-utils'

// Proxy-backed so Object.keys(localStorage) enumerates stored keys the same way
// real browser localStorage does — lsInvalidate relies on that to bulk-delete by prefix.
function makeMemoryStorage(): Storage {
  const store = new Map<string, string>()
  const methods: Record<string, unknown> = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
  }
  return new Proxy({} as Storage, {
    get(_target, prop) {
      if (prop === 'length') return store.size
      if (prop in methods) return methods[prop as string]
      return store.get(prop as string)
    },
    ownKeys() { return Array.from(store.keys()) },
    getOwnPropertyDescriptor(_target, prop) {
      if (store.has(prop as string)) return { enumerable: true, configurable: true, value: store.get(prop as string) }
      return undefined
    },
  })
}

describe('cachedFetch — in-flight dedup fan-out', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('two concurrent calls on a cold key both receive the fresh payload via a single fetch', async () => {
    let resolveFetch!: (value: unknown) => void
    const fetchPromise = new Promise((resolve) => { resolveFetch = resolve })
    const fetchSpy = vi.fn(() => fetchPromise)
    vi.stubGlobal('fetch', fetchSpy)

    const received: unknown[] = []
    const p1 = cachedFetch('dedup-test-key', '/api/dedup-test', 60, (d) => received.push(d))
    const p2 = cachedFetch('dedup-test-key', '/api/dedup-test', 60, (d) => received.push(d))

    // Let both calls run past their cache-read and in-flight check before the
    // network resolves, so the second call has a chance to join as a waiter
    // (or wrongly fire its own fetch, which is exactly what this test guards against).
    await Promise.resolve()
    await Promise.resolve()

    resolveFetch({ ok: true, json: async () => ({ hello: 'world' }) })
    await Promise.all([p1, p2])

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(received).toEqual([{ hello: 'world' }, { hello: 'world' }])
  })
})

describe('cachedFetch — freshWithinTtl short-circuit', () => {
  let storage: Storage
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T12:00:00Z'))
    storage = makeMemoryStorage()
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('sessionStorage', makeMemoryStorage())
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('skips the network fetch when the cached entry is within its real ttlSeconds', async () => {
    const entry = { data: { v: 1 }, expiresAt: Date.now() + 24 * 60 * 60 * 1000, cachedAt: Date.now() }
    storage.setItem('ta_cache:fresh-key', JSON.stringify(entry))

    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const received: unknown[] = []
    const hit = await cachedFetch('fresh-key', '/api/fresh-key', 60, d => received.push(d), { freshWithinTtl: true })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(hit).toBe(true)
    expect(received).toEqual([{ v: 1 }])
  })

  it('still fetches when the cached entry is older than its real ttlSeconds (localStorage floor keeps it non-expired)', async () => {
    const cachedAt = Date.now() - 120_000 // written 2 min ago
    const entry = { data: { v: 1 }, expiresAt: Date.now() + 24 * 60 * 60 * 1000, cachedAt }
    storage.setItem('ta_cache:stale-key', JSON.stringify(entry))

    const fetchSpy = vi.fn(async () => ({ ok: true, json: async () => ({ v: 2 }) }))
    vi.stubGlobal('fetch', fetchSpy)

    const received: unknown[] = []
    await cachedFetch('stale-key', '/api/stale-key', 60, d => received.push(d), { freshWithinTtl: true })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(received).toEqual([{ v: 1 }, { v: 2 }])
  })

  it('fetches on a cold key (no cached entry) regardless of freshWithinTtl', async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true, json: async () => ({ v: 3 }) }))
    vi.stubGlobal('fetch', fetchSpy)

    const received: unknown[] = []
    await cachedFetch('missing-key', '/api/missing-key', 60, d => received.push(d), { freshWithinTtl: true })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(received).toEqual([{ v: 3 }])
  })

  it('a write-group invalidation forces the next read to fetch even though the entry was fresh', async () => {
    const entry = { data: { v: 1 }, expiresAt: Date.now() + 24 * 60 * 60 * 1000, cachedAt: Date.now() }
    storage.setItem('ta_cache:invalidated-key', JSON.stringify(entry))
    await invalidateCache('invalidated-key')

    const fetchSpy = vi.fn(async () => ({ ok: true, json: async () => ({ v: 4 }) }))
    vi.stubGlobal('fetch', fetchSpy)

    const received: unknown[] = []
    await cachedFetch('invalidated-key', '/api/invalidated-key', 60, d => received.push(d), { freshWithinTtl: true })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(received).toEqual([{ v: 4 }])
  })
})

describe('readTodayCacheSync — day-boundary guard', () => {
  let storage: Storage
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T12:00:00Z'))
    storage = makeMemoryStorage()
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('sessionStorage', makeMemoryStorage())
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('ignores an entry stored for a previous day (does not flash yesterday\'s data)', () => {
    // Same on-disk shape lsSet/setCached produce: an `ls entry` wrapping the
    // {date, data} envelope cachedFetchToday's `toStored` writes.
    const entry = { data: { date: '2026-07-02', data: { score: 1 } }, expiresAt: Date.now() + 60_000 }
    storage.setItem('ta_cache:stale-today-key', JSON.stringify(entry))
    expect(readTodayCacheSync('stale-today-key')).toBeNull()
  })

  it('returns the payload for an entry stored earlier today', () => {
    const entry = { data: { date: todayInTz(), data: { score: 2 } }, expiresAt: Date.now() + 60_000 }
    storage.setItem('ta_cache:fresh-today-key', JSON.stringify(entry))
    expect(readTodayCacheSync('fresh-today-key')).toEqual({ score: 2 })
  })

  it('cachedFetchToday round-trip: a fetched payload is wrapped in the envelope and reads back correctly the same day', async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true, json: async () => ({ days: [1, 2, 3] }) }))
    vi.stubGlobal('fetch', fetchSpy)

    const received: unknown[] = []
    await cachedFetchToday('weekly-stats-rt', '/api/weekly-stats', 60, d => received.push(d))
    expect(received).toEqual([{ days: [1, 2, 3] }])

    // The stored shape must be the {date, data} envelope — a bare/raw write from a
    // different code path (e.g. a stale writer using plain cachedFetch/setCached)
    // would fail this exact round-trip, which is the Task 1 regression this guards.
    expect(readTodayCacheSync('weekly-stats-rt')).toEqual({ days: [1, 2, 3] })
  })
})

describe('isBodyMetadataFresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T12:00:00Z'))
  })
  afterEach(() => { vi.useRealTimers() })

  it('treats a payload with no today record as fresh (nothing logged yet, not stale)', () => {
    expect(isBodyMetadataFresh({ today: null })).toBe(true)
    expect(isBodyMetadataFresh(null)).toBe(true)
    expect(isBodyMetadataFresh(undefined)).toBe(true)
  })

  it('treats a today record stamped with today\'s date as fresh', () => {
    expect(isBodyMetadataFresh({ today: { date: todayInTz() } })).toBe(true)
  })

  it('rejects a today record stamped with a previous day', () => {
    expect(isBodyMetadataFresh({ today: { date: '2026-07-02' } })).toBe(false)
  })

  // Q-478. The date on the payload is stamped by the SERVER in the user's timezone; the
  // guard computes its own. 12:00 UTC is 22:00 in Brisbane on the 3rd and 08:00 in New
  // York on the same 3rd — but move two hours later and the two zones are on different
  // calendar days, which is when the guard used to start rejecting a payload that is in
  // fact today's. Drop the tz argument from either helper and both cases below fail.
  it('honours the user timezone rather than Brisbane when the two are on different days', () => {
    vi.setSystemTime(new Date('2026-07-03T14:30:00Z')) // Brisbane 2026-07-04 00:30, New York 2026-07-03 10:30
    expect(isBodyMetadataFresh({ today: { date: '2026-07-03' } }, 'America/New_York')).toBe(true)
    expect(isBodyMetadataFresh({ today: { date: '2026-07-04' } }, 'America/New_York')).toBe(false)
    // Same instant, same payload, Brisbane user — the opposite answer, and the reason
    // passing no tz silently gives a New York user the Brisbane one.
    expect(isBodyMetadataFresh({ today: { date: '2026-07-03' } })).toBe(false)
    expect(isBodyMetadataFresh({ today: { date: '2026-07-04' } })).toBe(true)
  })
})

describe('isWorkoutDataToday', () => {
  afterEach(() => { vi.useRealTimers() })

  it('rejects a payload with no dataDate (older cache entry)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T12:00:00Z')) // 2026-07-03 22:00 AEST
    expect(isWorkoutDataToday(null)).toBe(false)
    expect(isWorkoutDataToday(undefined)).toBe(false)
    expect(isWorkoutDataToday({})).toBe(false)
  })

  it('accepts a payload dataDate matching AEST today just before midnight (23:59 local)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T13:59:00Z')) // 2026-07-03 23:59 AEST
    expect(isWorkoutDataToday({ dataDate: '2026-07-03' })).toBe(true)
    expect(isWorkoutDataToday({ dataDate: '2026-07-04' })).toBe(false)
  })

  it('rolls over to reject yesterday\'s dataDate just after midnight (00:01 local)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T14:01:00Z')) // 2026-07-04 00:01 AEST
    expect(isWorkoutDataToday({ dataDate: '2026-07-03' })).toBe(false)
    expect(isWorkoutDataToday({ dataDate: '2026-07-04' })).toBe(true)
  })

  // Q-478, and this is the one with a visible consequence: a false here strips
  // loggedTodayInSession from every exercise, so a New York user's workout screen shows
  // sets they already logged as not yet done. Drop the tz argument and this fails.
  it('rolls over on the user\'s midnight, not Brisbane\'s', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T14:01:00Z')) // Brisbane 07-04 00:01, New York 07-03 10:01
    expect(isWorkoutDataToday({ dataDate: '2026-07-03' }, 'America/New_York')).toBe(true)
    expect(isWorkoutDataToday({ dataDate: '2026-07-04' }, 'America/New_York')).toBe(false)
  })

  // A Brisbane user must be unaffected by the new parameter — the whole change is a no-op
  // for the owner, and that is what makes it safe to ship without a device run.
  it('is unchanged for a Brisbane user whether tz is passed or omitted', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T13:59:00Z')) // 2026-07-03 23:59 AEST
    expect(isWorkoutDataToday({ dataDate: '2026-07-03' }, 'Australia/Brisbane'))
      .toBe(isWorkoutDataToday({ dataDate: '2026-07-03' }))
    expect(isBodyMetadataFresh({ today: { date: '2026-07-03' } }, 'Australia/Brisbane'))
      .toBe(isBodyMetadataFresh({ today: { date: '2026-07-03' } }))
  })
})

/**
 * **Q-402.** The owner reported Home's energy-balance widget never updating without an app restart.
 * The eviction was never broken — `lib/cache-groups.ts` clears `energy-balance:` from six write
 * groups and always did. What was missing is that nothing told the component reading it to go and
 * look again, so a `useEffect(…, [])` in the persistent tab shell held its first payload forever.
 *
 * These assert the signal that closes that gap. `useCachedValue` is the consumer and cannot be
 * asserted here — both vitest projects are `environment: 'node'` with no `@testing-library/react` —
 * so this covers the half that is testable, and the E2E-less half is stated in the journal.
 */
describe('invalidation subscribers', () => {
  it('tells subscribers which prefix was invalidated', async () => {
    const seen: string[] = []
    const off = subscribeToInvalidation(p => { seen.push(p) })
    await invalidateCache('energy-balance:')
    off()
    expect(seen).toEqual(['energy-balance:'])
  })

  it('stops telling a subscriber that has unsubscribed', async () => {
    const seen: string[] = []
    const off = subscribeToInvalidation(p => { seen.push(p) })
    off()
    await invalidateCache('energy-balance:')
    expect(seen).toEqual([])
  })

  /**
   * A group clears a PREFIX, and the key a component holds is longer than it
   * (`energy-balance:` vs `energy-balance:2026-08-19`). If this direction were not covered, the
   * signal would fire and the one hook it exists for would ignore it — which is the original bug
   * with an extra step.
   */
  it('fires for a prefix broader than the key a reader holds', async () => {
    const key = `energy-balance:${todayInTz()}`
    let matched = false
    const off = subscribeToInvalidation(prefix => {
      if (key.startsWith(prefix) || prefix.startsWith(key)) matched = true
    })
    await invalidateCache('energy-balance:')
    off()
    expect(matched).toBe(true)
  })

  it('does not fire a reader whose key is unrelated', async () => {
    let matched = false
    const off = subscribeToInvalidation(prefix => {
      const key = 'readiness-score'
      if (key.startsWith(prefix) || prefix.startsWith(key)) matched = true
    })
    await invalidateCache('energy-balance:')
    off()
    expect(matched).toBe(false)
  })

  /**
   * This runs on every write path in the app, so one bad listener must not turn a mutation into a
   * failed one. Without the try/catch the loop would abort and every later subscriber would go
   * unnotified — a silent, partial version of the bug being fixed.
   */
  it('a throwing subscriber does not stop the others or the invalidation', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const seen: string[] = []
    const offBad = subscribeToInvalidation(() => { throw new Error('listener blew up') })
    const offGood = subscribeToInvalidation(p => { seen.push(p) })
    await expect(invalidateCache('energy-balance:')).resolves.toBeUndefined()
    offBad(); offGood()
    errorSpy.mockRestore()
    expect(seen).toEqual(['energy-balance:'])
  })
})

/**
 * RV-69 — a response can be worth painting and not worth keeping.
 *
 * The AI prose routes now answer 200 with `degraded: true` and a deterministic readout when the
 * model fails. That is the right thing to show — it is the user's own figures — and the wrong thing
 * to store: the workout recap's key holds for 24h and the card's only retry is a refetch, so a
 * cached fallback outlives every attempt to replace it.
 */
describe('cachedFetch — shouldCache', () => {
  let storage: Storage
  beforeEach(() => {
    storage = makeMemoryStorage()
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('sessionStorage', makeMemoryStorage())
  })
  afterEach(() => { vi.unstubAllGlobals() })

  const respond = (body: unknown) =>
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body })))

  it('paints a rejected response but does not store it', async () => {
    respond({ recap: 'as recorded: 45 min', degraded: true })
    const seen: unknown[] = []
    await cachedFetch<{ degraded?: boolean }>(
      'should-cache-degraded', '/api/recap', 3600, d => seen.push(d),
      { shouldCache: d => !d.degraded },
    )
    expect(seen).toEqual([{ recap: 'as recorded: 45 min', degraded: true }])
    expect(storage.getItem('ta_cache:should-cache-degraded')).toBeNull()
  })

  it('stores an accepted response exactly as before', async () => {
    respond({ recap: 'a tidy recap' })
    await cachedFetch<{ degraded?: boolean }>(
      'should-cache-ok', '/api/recap', 3600, () => {},
      { shouldCache: d => !d.degraded },
    )
    expect(storage.getItem('ta_cache:should-cache-ok')).toContain('a tidy recap')
  })

  it('stores unconditionally when no predicate is given', async () => {
    respond({ recap: 'whatever', degraded: true })
    await cachedFetch('should-cache-absent', '/api/recap', 3600, () => {})
    expect(storage.getItem('ta_cache:should-cache-absent')).toContain('whatever')
  })

  // #4546: `cachedFetchToday` takes the same option; the running-plan callers rely on it to keep a
  // marked answer off the saved copy of the day.
  it('cachedFetchToday paints a rejected response but does not store it', async () => {
    respond({ run: null, degraded: true })
    const seen: unknown[] = []
    await cachedFetchToday<{ degraded?: boolean }>(
      'today-should-cache-degraded', '/api/running-plan', 3600, d => seen.push(d),
      { shouldCache: d => !d.degraded },
    )
    expect(seen).toEqual([{ run: null, degraded: true }])
    expect(storage.getItem('ta_cache:today-should-cache-degraded')).toBeNull()
  })

  it('cachedFetchToday stores an accepted response, and everything when no predicate is given', async () => {
    respond({ run: 'a whole answer' })
    await cachedFetchToday<{ degraded?: boolean }>(
      'today-should-cache-ok', '/api/running-plan', 3600, () => {}, { shouldCache: d => !d.degraded },
    )
    expect(storage.getItem('ta_cache:today-should-cache-ok')).toContain('a whole answer')
    respond({ run: 'unmarked store', degraded: true })
    await cachedFetchToday('today-should-cache-absent', '/api/running-plan', 3600, () => {})
    expect(storage.getItem('ta_cache:today-should-cache-absent')).toContain('unmarked store')
  })
})

// LB-150 — the envelope's "today" is the USER's today. At 20:00 UTC on 2026-07-03 it is already the
// 4th in Brisbane but still the 3rd in New York, so a New York user's cache must be judged by the 3rd.
describe("the today envelope keys on the user's timezone (LB-150)", () => {
  let storage: Storage
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-03T20:00:00Z'))
    storage = makeMemoryStorage()
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('sessionStorage', makeMemoryStorage())
    setCacheTimezone('America/New_York')
  })
  afterEach(() => { setCacheTimezone(undefined); vi.useRealTimers(); vi.unstubAllGlobals() })

  const put = (key: string, date: string) =>
    storage.setItem(`ta_cache:${key}`, JSON.stringify({ data: { date, data: { v: date } }, expiresAt: Date.now() + 60_000 }))

  it("reads an entry stamped with the user's today", () => {
    put('ny-today', '2026-07-03')
    expect(readTodayCacheSync('ny-today')).toEqual({ v: '2026-07-03' })
  })

  it("refuses an entry stamped with Brisbane's today, which is the user's tomorrow", () => {
    put('bne-today', '2026-07-04')
    expect(readTodayCacheSync('bne-today')).toBeNull()
  })

  it("stamps a fetched payload with the user's date, so it reads back the same day", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ x: 1 }) })))
    await cachedFetchToday('ny-fetched', '/api/x', 60, () => {})
    const stored = JSON.parse(storage.getItem('ta_cache:ny-fetched')!)
    expect(stored.data.date).toBe('2026-07-03')
    expect(readTodayCacheSync('ny-fetched')).toEqual({ x: 1 })
  })
})
