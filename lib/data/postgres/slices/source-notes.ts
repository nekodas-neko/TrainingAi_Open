// A connected source's day tags and rest periods (#3898, connector guide §3h and §3i): the generic
// tables `source_day_tags` and `source_rest_periods`. Nothing here knows a vendor; the connector
// passes its `source` id and its record ids. Every write is idempotent, nothing hard-deletes, and a
// row that would not change is not touched, so `updated_at` moves only for a real change.
//
// `comment` and `custom_name` are the person's private text: never log a row or a params list here.
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as s from '../schema'
import { collapseOnConflict } from '../collapse-conflicts'

type Db = NodePgDatabase<typeof s>

export interface SourceDayTagRow {
  sourceRecordId: string
  startDay: string
  endDay: string | null
  startAt: Date
  endAt: Date | null
  tagCodes: string[]
  customName: string | null
  comment: string | null
}

export interface SourceRestPeriodRow {
  sourceRecordId: string
  startDay: string
  endDay: string | null
  startAt: Date | null
  endAt: Date | null
  episodes: { at: string; tags: string[] }[]
}

/**
 * The record-id prefixes of a source that lists one entry in two collections, an older and a newer
 * one. Ids are not shared between them, so an entry is matched by the instant it was made (to the
 * second): an older record with a newer one at its instant is the same tag, and only the newer is live.
 */
export interface TagGenerations { olderPrefix: string; newerPrefix: string }

/** What to tombstone as gone from the source: rows lying wholly in `from`..`to` and not in `keepIds`. */
export interface AbsentSourceRecords {
  from: string
  to: string
  /** The collection's full list for those days. Empty tombstones nothing. */
  keepIds: string[]
  /** Only ids with this prefix belong to the collection that was listed. */
  idPrefix?: string
  dryRun?: boolean
  /** A row changed after this was not on the list and is left alone. */
  readStartedAt?: Date
}

const second = (d: Date) => Math.floor(d.getTime() / 1000)
const startsWith = (col: typeof s.sourceDayTags.sourceRecordId, prefix: string) => sql`starts_with(${col}, ${prefix})`

/**
 * Which tombstoned rows an upsert may bring back. `readStartedAt` is for a writer that read a list
 * first and writes later: a row deleted after it started is newer than its list and stays deleted.
 * Without it (a single record just fetched) any tombstone is lifted.
 */
const revivable = (deletedAt: typeof s.sourceDayTags.deletedAt | typeof s.sourceRestPeriods.deletedAt, readStartedAt?: Date): SQL =>
  readStartedAt ? or(isNull(deletedAt), lt(deletedAt, readStartedAt))! : sql`TRUE`

export async function upsertSourceDayTags(
  db: Db, userId: string, source: string, rows: SourceDayTagRow[], generations: TagGenerations, readStartedAt?: Date,
): Promise<number> {
  if (rows.length === 0) return 0
  const { olderPrefix, newerPrefix } = generations
  const t = s.sourceDayTags
  const all = collapseOnConflict(rows, r => r.sourceRecordId)
  const older = all.filter(r => r.sourceRecordId.startsWith(olderPrefix))
  const others = all.filter(r => !r.sourceRecordId.startsWith(olderPrefix))

  return db.transaction(async tx => {
    // The two collections arrive as separate events; without this, two writers could each miss the
    // other's row and store the tag twice.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`source-day-tags:${userId}`}))`)

    const upsert = async (batch: SourceDayTagRow[]) => {
      if (batch.length === 0) return
      await tx.insert(t).values(batch.map(r => ({ ...r, userId, source })))
        .onConflictDoUpdate({
          target: [t.userId, t.source, t.sourceRecordId],
          set: {
            startDay: sql`excluded.start_day`, endDay: sql`excluded.end_day`,
            startAt: sql`excluded.start_at`, endAt: sql`excluded.end_at`,
            tagCodes: sql`excluded.tag_codes`, customName: sql`excluded.custom_name`, comment: sql`excluded.comment`,
            // A record the source sends again is live again.
            deletedAt: sql`NULL`, updatedAt: sql`now()`,
          },
          setWhere: and(revivable(t.deletedAt, readStartedAt), sql`(${t.deletedAt} IS NOT NULL OR (${t.startDay}, ${t.endDay}, ${t.startAt}, ${t.endAt}, ${t.tagCodes}, ${t.customName}, ${t.comment})
            IS DISTINCT FROM (excluded.start_day, excluded.end_day, excluded.start_at, excluded.end_at, excluded.tag_codes, excluded.custom_name, excluded.comment))`),
        })
    }

    await upsert(others)

    // Deleted newer records count too: a tag deleted at the source must not come back through the
    // older collection.
    await tx.execute(sql`
      UPDATE source_day_tags AS o SET deleted_at = now(), updated_at = now()
       WHERE o.user_id = ${userId} AND o.source = ${source} AND o.deleted_at IS NULL
         AND starts_with(o.source_record_id, ${olderPrefix})
         AND EXISTS (SELECT 1 FROM source_day_tags n
                      WHERE n.user_id = o.user_id AND n.source = o.source
                        AND starts_with(n.source_record_id, ${newerPrefix})
                        AND date_trunc('second', n.start_at) = date_trunc('second', o.start_at))`)

    let kept: SourceDayTagRow[] = []
    if (older.length > 0) {
      // By the instant alone, like the UPDATE above: the two records of one tag may name different
      // days. The batch's first and last second bound the read.
      const seconds = older.map(r => second(r.startAt))
      const newer = await tx.select({ startAt: t.startAt }).from(t).where(and(
        eq(t.userId, userId), eq(t.source, source), startsWith(t.sourceRecordId, newerPrefix),
        gte(t.startAt, new Date(Math.min(...seconds) * 1000)),
        lt(t.startAt, new Date((Math.max(...seconds) + 1) * 1000)),
      ))
      const taken = new Set(newer.map(r => second(r.startAt)))
      kept = older.filter(r => !taken.has(second(r.startAt)))
      await upsert(kept)
    }
    return others.length + kept.length
  })
}

export async function upsertSourceRestPeriods(
  db: Db, userId: string, source: string, rows: SourceRestPeriodRow[], readStartedAt?: Date,
): Promise<number> {
  if (rows.length === 0) return 0
  const t = s.sourceRestPeriods
  const values = collapseOnConflict(rows, r => r.sourceRecordId).map(r => ({ ...r, userId, source }))
  await db.insert(t).values(values)
    .onConflictDoUpdate({
      target: [t.userId, t.source, t.sourceRecordId],
      set: {
        startDay: sql`excluded.start_day`, endDay: sql`excluded.end_day`,
        startAt: sql`excluded.start_at`, endAt: sql`excluded.end_at`, episodes: sql`excluded.episodes`,
        deletedAt: sql`NULL`, updatedAt: sql`now()`,
      },
      setWhere: and(revivable(t.deletedAt, readStartedAt), sql`(${t.deletedAt} IS NOT NULL OR (${t.startDay}, ${t.endDay}, ${t.startAt}, ${t.endAt}, ${t.episodes})
        IS DISTINCT FROM (excluded.start_day, excluded.end_day, excluded.start_at, excluded.end_at, excluded.episodes))`),
    })
  return values.length
}

type NoteTable = typeof s.sourceDayTags | typeof s.sourceRestPeriods

/** Tombstones records the source deleted. Returns the rows newly tombstoned. */
async function tombstone(db: Db, t: NoteTable, userId: string, source: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0
  const rows = await db.update(t)
    .set({ deletedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(t.userId, userId), eq(t.source, source), inArray(t.sourceRecordId, ids), isNull(t.deletedAt)))
    .returning({ id: t.id })
  return rows.length
}

async function tombstoneAbsent(db: Db, t: NoteTable, userId: string, source: string, range: AbsentSourceRecords): Promise<number> {
  if (range.keepIds.length === 0) return 0
  const conditions: SQL[] = [
    eq(t.userId, userId), eq(t.source, source), isNull(t.deletedAt),
    gte(t.startDay, range.from),
    // A span reaching past the days that were read is left alone: the list need not include it.
    lte(sql`COALESCE(${t.endDay}, ${t.startDay})`, range.to),
    sql`${t.sourceRecordId} NOT IN (${sql.join(range.keepIds.map(id => sql`${id}`), sql`, `)})`,
  ]
  // A rest period still going has no last day to lie within the range, so a list without it says nothing.
  if (t === s.sourceRestPeriods) conditions.push(isNotNull(t.endDay))
  if (range.idPrefix) conditions.push(sql`starts_with(${t.sourceRecordId}, ${range.idPrefix})`)
  if (range.readStartedAt) conditions.push(lt(t.updatedAt, range.readStartedAt))
  if (range.dryRun) {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(t).where(and(...conditions))
    return row?.n ?? 0
  }
  const rows = await db.update(t)
    .set({ deletedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(...conditions))
    .returning({ id: t.id })
  return rows.length
}

export const tombstoneSourceDayTags = (db: Db, userId: string, source: string, ids: string[]) =>
  tombstone(db, s.sourceDayTags, userId, source, ids)
export const tombstoneSourceRestPeriods = (db: Db, userId: string, source: string, ids: string[]) =>
  tombstone(db, s.sourceRestPeriods, userId, source, ids)
export const tombstoneSourceDayTagsAbsent = (db: Db, userId: string, source: string, range: AbsentSourceRecords) =>
  tombstoneAbsent(db, s.sourceDayTags, userId, source, range)
export const tombstoneSourceRestPeriodsAbsent = (db: Db, userId: string, source: string, range: AbsentSourceRecords) =>
  tombstoneAbsent(db, s.sourceRestPeriods, userId, source, range)
