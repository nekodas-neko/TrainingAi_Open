// #5019: a body fat mean never mixes readings corrected to a DEXA scan with readings that were not.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { call, makeAccount, makeKey, raw } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501aa'

describe.skipIf(!canRun)('body fat by month', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    // The calibrated scale reads 8 under the scan; the third reading is another instrument's.
    for (const [date, pct, source] of [['2025-03-05', 19, 'scale_ble'], ['2025-03-06', 19, 'scale_ble'], ['2025-03-07', 25, 'manual']]) {
      await raw(`INSERT INTO body_metrics (user_id, date, body_fat_pct, source_map) VALUES ($1, $2, $3, $4)`,
        [USER, date, pct, JSON.stringify({ body_fat_pct: source })])
    }
    await raw(`INSERT INTO dexa_scans (user_id, scanned_on, pct_fat, source) VALUES ($1, '2025-03-05', 27, 'manual')`, [USER])
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('gives each its own mean and count', async () => {
    const { data } = await call(key, 'body_history', { group: 'month', from: '2025-03-01', to: '2025-03-31' })
    expect(data.records[0]).toMatchObject({
      estimated_body_fat_pct_corrected_to_dexa: 27, estimated_body_fat_pct_uncorrected: 25,
      days_in_mean: { estimated_body_fat_pct_corrected_to_dexa: 2, estimated_body_fat_pct_uncorrected: 1 },
    })
    expect(data.records[0]).not.toHaveProperty('estimated_body_fat_pct')
  })
})
