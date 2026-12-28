// #5237: weight and composition of a day are chosen separately, and the order readings arrive in
// does not change the day.
import { describe, it, expect } from 'vitest'
import { applyScaleReadingToBodyMetrics } from '../apply-reading'
import { computeBodyComposition } from '../composition'
import type { WorkoutRepository } from '@/lib/data/repository'
import { toAestDay } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
const PROFILE = { heightCm: 175, ageYears: 40, sex: 'male' as const }

interface Reading { at: string; kg: number; ohms: number; storesComposition?: boolean }
const bare = (at: string, kg: number): Reading => ({ at, kg, ohms: 0 })
const full = (at: string, kg: number, ohms = 500): Reading => ({ at, kg, ohms })

const compositionOf = (r: Reading) =>
  r.ohms > 0 ? computeBodyComposition({ weightKg: r.kg, impedanceOhms: r.ohms, ...PROFILE }) : null

/** A store that merges like the real upsert: a null incoming value keeps the stored one. */
function scaleStore() {
  const samples: { id: number; measuredAt: Date; decoded: Record<string, unknown> }[] = []
  const days = new Map<string, Record<string, unknown>>()
  const repo = {
    listConfirmedScaleSamplesForDate: async (_u: string, date: string, tz: string) =>
      samples.filter(s => toAestDay(s.measuredAt, tz) === date),
    getConfirmedScaleTrendForDate: async (_u: string, date: string) => {
      const kg = days.get(date)?.weightKg as number | undefined
      return kg == null ? null : { weightKg: kg }
    },
    upsertBodyMetrics: async (_u: string, rows: Record<string, unknown>[]) => {
      for (const row of rows) {
        const date = row.date as string
        const stored = { ...days.get(date) }
        for (const [k, v] of Object.entries(row)) if (v != null) stored[k] = v
        days.set(date, stored)
      }
    },
  } as unknown as WorkoutRepository

  /** The two steps both ingest routes take: archive the raw reading, then apply it. */
  async function send(r: Reading) {
    const measuredAt = new Date(r.at)
    const composition = compositionOf(r)
    samples.push({
      id: samples.length + 1, measuredAt,
      decoded: {
        weightKg: r.kg, impedanceOhmsA: r.ohms, impedanceOhmsB: r.ohms,
        ...(r.storesComposition === false ? {} : composition ?? {}),
      },
    })
    return applyScaleReadingToBodyMetrics(repo, 'u1', { measuredAt, tz: TZ, weightKg: r.kg, composition, profile: PROFILE })
  }
  return { send, days }
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items]
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]))
}

const DAY = '2026-03-10'
const at = (minute: number) => `2026-03-09T21:${String(minute).padStart(2, '0')}:00Z` // 07:xx local

async function dayAfter(readings: Reading[]) {
  const store = scaleStore()
  for (const r of readings) await store.send(r)
  return store.days.get(DAY)!
}

/** The day every order of `readings` must give: `weightKg`, and `from`'s composition whole. */
async function expectEveryOrder(readings: Reading[], weightKg: number, from: Reading | null) {
  for (const order of permutations(readings)) {
    const label = order.map(r => `${r.kg}/${r.ohms}`).join(' then ')
    expect(await dayAfter(order), label).toEqual({ date: DAY, weightKg, ...(from ? compositionOf(from) : {}) })
  }
}

describe('two readings on one day (#5237)', () => {
  it('keeps the composition of a proper reading that is heavier than a no-contact one', async () => {
    const socks = bare(at(0), 80.0)
    const barefoot = full(at(2), 80.4)
    await expectEveryOrder([socks, barefoot], 80.0, barefoot)
  })

  it('does not lose the composition when a lighter no-contact reading follows', async () => {
    const barefoot = full(at(0), 80.4)
    const socks = bare(at(2), 80.0)
    await expectEveryOrder([barefoot, socks], 80.0, barefoot)
  })

  it('takes the composition whole from the lightest reading that has one', async () => {
    const heavy = full(at(0), 81.2, 430)
    const middle = full(at(2), 80.6, 560)
    const socks = bare(at(4), 80.0)
    await expectEveryOrder([heavy, middle, socks], 80.0, middle)
  })

  it('settles equal weights the same way in every order', async () => {
    const first = full(at(0), 80.0, 480)
    const second = full(at(2), 80.0, 540)
    const socks = bare(at(4), 80.0)
    await expectEveryOrder([second, socks, first], 80.0, first)
  })

  it('gives the day of the readings that remain when one was removed before they arrived', async () => {
    const other = full(at(2), 80.6, 520)
    const socks = bare(at(4), 80.0)
    await expectEveryOrder([other, socks], 80.0, other)
    // The app has no way to delete a confirmed reading. A day already stored is never raised.
    const store = scaleStore()
    await store.send(full(at(0), 79.8))
    await store.send(socks)
    expect(store.days.get(DAY)!.weightKg).toBe(79.8)
  })

  it('works out the composition of a reading confirmed later, which the archive does not hold', async () => {
    const confirmed = { ...full(at(0), 80.4), storesComposition: false }
    const socks = bare(at(2), 80.0)
    await expectEveryOrder([confirmed, socks], 80.0, confirmed)
  })

  it('reaches the same day when a reading arrives a day late', async () => {
    const monday = [full(at(0), 80.6), bare(at(2), 80.0)]
    const tuesday = bare('2026-03-10T21:00:00Z', 80.2)
    const store = scaleStore()
    await store.send(monday[1])
    await store.send(tuesday)
    await store.send(monday[0])
    expect(store.days.get(DAY)).toEqual({ date: DAY, weightKg: 80.0, ...compositionOf(monday[0]) })
    expect(store.days.get('2026-03-11')).toEqual({ date: '2026-03-11', weightKg: 80.2 })
  })

  it('says the trend changed only when the reading set a new lowest weight', async () => {
    const store = scaleStore()
    expect((await store.send(bare(at(0), 80.0))).trendUpdated).toBe(true)
    expect((await store.send(full(at(2), 80.4))).trendUpdated).toBe(false)
    expect((await store.send(full(at(4), 79.6))).trendUpdated).toBe(true)
  })
})
