// "Who sees what" (#4848): the feed type lists `level_up` and `season_badge` fields that no route sends, and the page
// labels them null. This calls the real `loadFriendFeed` and fails if it emits another kind or fills another payload
// key, so an emitter for a new kind cannot ship without `FEED_KINDS_SENT` (and the labels beside it) being updated.
import { describe, expect, it } from 'vitest'
import { loadFriendFeed } from '../slices/friend-feed'
import { FEED_KINDS_SENT, FEED_PAYLOAD_FIELDS } from '@trainingai/shared/sharing/what-others-see'

const FRIEND = '00000000-0000-4000-8000-0000000000b2'
const at = (n: number) => new Date(Date.UTC(2026, 11, n, 12))

// A drizzle-style chain that answers each query, in the order the loader starts them, with the next prepared rows.
// It counts the queries: a new feed source needs a query of its own, and an unprepared query would answer no rows and
// let the new kind slip past the checks below, so each test also asserts the loader started exactly the queries it
// prepared (#4859 review).
const dbWith = (...answers: unknown[][]) => {
  const queue = [...answers]
  const counter = { queries: 0 }
  const rest = (rows: unknown[]): unknown =>
    new Proxy({}, { get: (_t, prop) => (prop === 'then' ? (ok: (v: unknown) => unknown) => Promise.resolve(rows).then(ok) : () => rest(rows)) })
  const select = (): unknown => {
    counter.queries += 1
    return rest(queue.shift() ?? [])
  }
  return { db: { select } as never, counter, prepared: answers.length }
}

describe('the friend feed emits only the kinds the page names (#4848)', () => {
  it('emits only pr and session events, each filling only the payload keys the page lists', async () => {
    const { db, counter, prepared } = dbWith(
      [{ id: 'pr-1', userId: FRIEND, exerciseName: 'Test squat', estimated1rm: 100, achievedAt: at(5) }],
      [{ id: 'ws-1', userId: FRIEND, startedAt: at(4), completedAt: at(4) }],
      [{ id: FRIEND, displayName: 'Test Friend', name: null, avatar: null, equippedTitle: null }],
    )
    const { events } = await loadFriendFeed(db, [FRIEND])
    expect(counter.queries, 'a new feed query: prepare its rows here and name its kind on the page').toBe(prepared)
    expect(events.map(e => e.eventKind).sort()).toEqual(['pr', 'session'])
    const kinds = new Set(events.map(e => e.eventKind))
    for (const kind of kinds) expect(Object.keys(FEED_KINDS_SENT), `feed emits "${kind}": name it on the page`).toContain(kind)
    for (const event of events) {
      const allowed = FEED_KINDS_SENT[event.eventKind as keyof typeof FEED_KINDS_SENT] as readonly string[]
      expect(Object.keys(event.payload).sort(), `payload of a ${event.eventKind} event`).toEqual([...allowed].sort())
      for (const key of Object.keys(event.payload)) expect(Object.keys(FEED_PAYLOAD_FIELDS)).toContain(key)
    }
    // `level_up` and `season_badge` carry fields the page labels null: they must still be unsent.
    expect(events.map(e => e.type).sort()).toEqual(['achievement', 'pr'])
  })

  it('every kind the page says is sent is one the loader can emit', async () => {
    const { db, counter, prepared } = dbWith(
      [{ id: 'pr-1', userId: FRIEND, exerciseName: 'Test squat', estimated1rm: 100, achievedAt: at(5) }],
      [{ id: 'ws-1', userId: FRIEND, startedAt: at(4), completedAt: at(4) }],
      [{ id: FRIEND, displayName: 'Test Friend', name: null, avatar: null, equippedTitle: null }],
    )
    const { events } = await loadFriendFeed(db, [FRIEND])
    expect(counter.queries, 'a new feed query: prepare its rows here and name its kind on the page').toBe(prepared)
    expect([...new Set(events.map(e => e.eventKind))].sort()).toEqual(Object.keys(FEED_KINDS_SENT).sort())
  })
})
