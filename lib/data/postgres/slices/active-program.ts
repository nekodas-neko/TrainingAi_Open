import { sql, type SQL } from 'drizzle-orm'

/**
 * The SQL form of `resolveActiveProgram` (`@trainingai/shared/programs/active-program`, #5194): the
 * program switched on, else the oldest not deleted, the id breaking a tie so the pick is stable.
 * For a query that joins or filters on "the active program": `p.id = ${activeProgramIdSql(userId)}`.
 */
export function activeProgramIdSql(userId: string): SQL {
  return sql`(SELECT ap.id FROM programs ap
    WHERE ap.user_id = ${userId}::uuid AND ap.deleted_at IS NULL
    ORDER BY ap.is_active DESC, ap.created_at, ap.id
    LIMIT 1)`
}

/** The same for many people at once, one program each: `p.id IN ${activeProgramIdsSql(userIds)}`. */
export function activeProgramIdsSql(userIds: string[]): SQL {
  return sql`(SELECT DISTINCT ON (ap.user_id) ap.id FROM programs ap
    WHERE ap.user_id IN (${sql.join(userIds.map(id => sql`${id}::uuid`), sql`, `)}) AND ap.deleted_at IS NULL
    ORDER BY ap.user_id, ap.is_active DESC, ap.created_at, ap.id)`
}
