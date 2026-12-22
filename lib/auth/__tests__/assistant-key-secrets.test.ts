// #5019. What can be checked without a database: only a whole key is hashed, the only secret
// column is the hash, and it is out of the export and the read-only views.
import { describe, it, expect } from 'vitest'
import { createHash, randomBytes } from 'crypto'
import { readFileSync } from 'fs'
import path from 'path'
import { getTableColumns } from 'drizzle-orm'
import { ASSISTANT_KEY_PREFIX } from '@trainingai/shared/assistant/key'
import { hashAssistantKey } from '@/lib/auth/assistant-key-hash'
import { assistantKeys } from '@/lib/data/postgres/schema'
import { EXCLUDED, EXPORTED } from '@/lib/export/export-map'

describe('assistant keys are stored as a hash (#5019)', () => {
  it('hashes a whole key and nothing else', () => {
    const key = ASSISTANT_KEY_PREFIX + randomBytes(32).toString('base64url')
    expect(hashAssistantKey(key)).toBe(createHash('sha256').update(key).digest('hex'))
    for (const bad of ['', key.slice(0, -1), `${key}a`, key.slice(ASSISTANT_KEY_PREFIX.length), `${key.slice(0, -1)} `]) {
      expect(hashAssistantKey(bad)).toBeNull()
    }
  })

  it('has no column that could hold the key, and is not exported', () => {
    const names = Object.values(getTableColumns(assistantKeys)).map(c => c.name)
    expect(names.filter(n => /token|secret|raw|hash|^key/i.test(n))).toEqual(['key_hash'])
    expect(EXPORTED).not.toHaveProperty('assistant_keys')
    expect(EXCLUDED.assistant_keys?.category).toBe('credentials')
  })

  it('the read-only view leaves the hash out', () => {
    const sql = readFileSync(path.resolve(__dirname, '../../data/postgres/claude-ro-views.sql'), 'utf8')
    const view = sql.slice(sql.indexOf('CREATE VIEW claude_ro.assistant_keys AS'))
    const body = view.slice(0, view.indexOf(';'))
    expect(body).toContain('t.last4')
    expect(body).not.toContain('key_hash')
  })
})
