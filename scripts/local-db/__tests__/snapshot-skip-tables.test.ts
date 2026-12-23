// #5019. A table whose view withholds a NOT NULL column cannot be restored from a snapshot, so the
// restore has to skip it. Reads the script's set and the local database's own schema.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'
import { Pool } from 'pg'

const canRun = !!process.env.DATABASE_URL

describe.skipIf(!canRun)('snapshot restore skips tables it cannot fill', () => {
  it('lists every table whose view withholds a required column', async () => {
    const script = readFileSync(path.resolve(__dirname, '../snapshot.js'), 'utf8')
    const set = /const SKIP_TABLES = new Set\(\[([^\]]*)\]\)/.exec(script)?.[1] ?? ''
    const skipped = new Set([...set.matchAll(/'([^']+)'/g)].map(m => m[1]))
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })
    try {
      const { rows } = await pool.query<{ table_name: string }>(`
        SELECT DISTINCT c.table_name FROM information_schema.columns c
        JOIN information_schema.views v ON v.table_schema = 'claude_ro' AND v.table_name = c.table_name
        WHERE c.table_schema = 'public' AND c.is_nullable = 'NO' AND c.column_default IS NULL
          AND NOT EXISTS (SELECT 1 FROM information_schema.columns r
            WHERE r.table_schema = 'claude_ro' AND r.table_name = c.table_name AND r.column_name = c.column_name)
        ORDER BY 1`)
      // users is restored with a stand-in password hash by the script itself.
      expect(rows.map(r => r.table_name).filter(t => t !== 'users' && !skipped.has(t))).toEqual([])
      expect(skipped).toContain('assistant_keys')
      expect(skipped).toContain('native_refresh_tokens')
    } finally {
      await pool.end()
    }
  })
})
