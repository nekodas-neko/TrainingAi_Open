import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { getRepository } from '@/lib/data'
import { call, makeAccount, makeKey, raw, toolNames } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501a4'
const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
const d = (back: number) => shiftDateStr(today, -back)

describe.skipIf(!canRun)('body history and injuries', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    const repo = await getRepository()
    await repo.upsertBodyMetrics(USER, [
      { date: d(2), weightKg: 61, bodyFatPct: 24, waistCm: 70, caloriesKcal: 1999 },
      { date: d(1), weightKg: 63 },
      // Food only: not a body measurement.
      { date: d(3), caloriesKcal: 1888 },
      { date: d(400), weightKg: 55 },
    ], 'manual')
    await raw(
      `INSERT INTO dexa_scans (user_id, scanned_on, pct_fat, serial_number, provider_scan_id, notes, source)
       VALUES ($1, $2, 27, 'SERIAL-MADEUP', 'SCAN-MADEUP', 'Scanned at Madeup Clinic', 'manual')`, [USER, d(10)])
    await repo.saveBloodPanel(USER, {
      collectedOn: d(20), datePrecision: 'day', labName: 'Madeup Pathology', source: 'manual',
      analytes: [{ analyteKey: 'ferritin', label: 'Ferritin', valueNum: 41, valueOperator: null, unit: 'ug/L', refLow: 20, refHigh: 200, flagText: null }],
    } as never)
    await repo.saveMeasuredRmr(USER, { measuredOn: d(30), rmrKcal: 1450, weightKgAtTest: 61, ffmKgAtTest: 46, method: 'indirect_calorimetry', provider: 'Madeup Lab', notes: 'at Madeup Lab' } as never)
    await repo.createInjury(USER, { muscleName: 'Hamstrings', severity: 'mild', startedDate: d(200), resolvedDate: d(150), notes: null })
    await repo.createInjury(USER, { muscleName: 'Shoulders', severity: 'moderate', startedDate: d(5), resolvedDate: null, notes: 'Sore pressing, tell bob@example.org' })
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('lists measured days newest first with units, nulls with reasons, and nothing from other areas', async () => {
    const { data, text } = await call(key, 'body_history')
    expect(data.records.map((r: { date: string }) => r.date)).toEqual([d(1), d(2)])
    expect(data.records[1]).toMatchObject({ weight_kg: 61, waist_cm: 70, estimated_body_fat_pct_as_read: 24 })
    expect(data.records[0].waist_cm).toBeNull()
    expect(data.missing_reasons.waist_cm).toBe('not recorded')
    expect(text).not.toContain('1999')
  })

  it('answers a long range by month, averaging only the days that recorded a figure', async () => {
    const { data } = await call(key, 'body_history', { group: 'month' })
    const all = data.records as { days_recorded: number; weight_kg: number }[]
    expect(all.reduce((n, r) => n + r.days_recorded, 0)).toBe(3)
    expect(all.at(-1)).toMatchObject({ weight_kg: 55 })
  })

  it('pages, and says how to ask for more', async () => {
    const { data } = await call(key, 'body_history', { limit: 1 })
    expect(data.page).toMatchObject({ total: 2, has_more: true, next_offset: 1 })
    const next = await call(key, 'body_history', { limit: 1, offset: 1 })
    expect(next.data.records[0].date).toBe(d(2))
    expect(next.data.page.has_more).toBe(false)
  })

  it('caps the range of a day by day answer and refuses a date that is not one', async () => {
    expect((await call(key, 'body_history', { from: d(1000) })).isError).toBe(true)
    expect((await call(key, 'body_history', { from: '2026-02-30' })).isError).toBe(true)
  })

  it('answers scans, panels and metabolic tests without identifiers, places or provider notes', async () => {
    const dexa = await call(key, 'body_history', { section: 'dexa' })
    expect(dexa.data.scans[0]).toMatchObject({ date: d(10), fat_pct: 27 })
    const blood = await call(key, 'body_history', { section: 'blood' })
    expect(blood.data.panels[0].results[0]).toMatchObject({ analyte: 'Ferritin', value: 41, unit: 'ug/L' })
    const rmr = await call(key, 'body_history', { section: 'metabolic' })
    expect(rmr.data.tests[0]).toMatchObject({ resting_metabolic_rate_kcal_per_day: 1450 })
    for (const text of [dexa.text, blood.text, rmr.text]) expect(text).not.toMatch(/madeup/i)
  })

  it('lists current injuries first and removes an email typed into a note', async () => {
    const { data, text } = await call(key, 'injuries')
    expect(data.injuries.map((i: { area_of_body: string }) => i.area_of_body)).toEqual(['Shoulders', 'Hamstrings'])
    expect(data.injuries[0]).toMatchObject({ current: true, resolved_date: null, note: 'Sore pressing, tell [email removed]' })
    expect(data.missing_reasons.resolved_date).toBe('still current')
    expect(text).not.toContain('example.org')
    expect((await call(key, 'injuries', { status: 'resolved' })).data.injuries).toHaveLength(1)
  })

  it('lists neither tool for a key without their areas', async () => {
    const other = await makeKey(USER, ['food'])
    expect(await toolNames(other.key)).not.toContain('body_history')
    expect(await toolNames(other.key)).not.toContain('injuries')
    await expect(call(other.key, 'injuries')).resolves.toMatchObject({ isError: true })
  })
})
