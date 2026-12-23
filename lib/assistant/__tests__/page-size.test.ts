// #5019: a page stays under about 40 KB, and paging past a cut page loses nothing.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { ASSISTANT_TOOLS } from '../tools'
import { call, makeAccount, makeKey, raw } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501af'
const d = (back: number) => shiftDateStr(todayInTz('Australia/Brisbane'), -back)

describe.skipIf(!canRun)('page size', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    for (let back = 1; back <= 40; back++) {
      await raw(`INSERT INTO activity_logs (user_id, date, activity_type, title, duration_min, notes) VALUES ($1, $2, 'run', 'Made up', 30, $3)`,
        [USER, d(back), 'made up '.repeat(400)])
    }
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('cuts a heavy page and gives the rest on the next ones', async () => {
    const seen: string[] = []
    let offset: number | undefined = 0
    while (offset !== undefined) {
      const res: Awaited<ReturnType<typeof call>> = await call(key, 'cardio_history', { limit: 40, offset })
      expect(res.text.length).toBeLessThan(40_000)
      seen.push(...res.data.activities.map((a: { date: string }) => a.date))
      offset = res.data.page.next_offset
    }
    expect(seen).toEqual(Array.from({ length: 40 }, (_, i) => d(i + 1)))
  })

  it('says how to ask for the next page in every paged tool\'s description', () => {
    const paged = ASSISTANT_TOOLS.filter(t => 'offset' in t.input.shape)
    expect(paged.length).toBe(9)
    for (const tool of paged) expect(tool.description, tool.name).toContain('page.next_offset')
  })
})
