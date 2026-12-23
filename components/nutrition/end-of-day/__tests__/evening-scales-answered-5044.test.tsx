// @vitest-environment jsdom
/** #5044, the web review: reopening is per scale, and the local row holds null for an untapped one. */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let saved: Record<string, unknown> | null = null
let held: Promise<void> | null = null
let broken = false
let signals: Promise<void> | null = null
let battery: unknown = null
const upsertDayCheckin = vi.fn(async (_row: Record<string, unknown>) => {})
const queueMutation = vi.fn(async (_m: { payload: Record<string, unknown> }) => {})
vi.mock('@/lib/local-store', () => ({
  getLocalStore: () => ({ getDayCheckin: async () => { await held; if (broken) throw new Error('no connection'); return saved }, upsertDayCheckin, queueMutation }),
}))
vi.mock('@/lib/local-store/push-then-revalidate', () => ({ pushThenRevalidate: () => {} }))
vi.mock('@/lib/cache-groups', () => ({ invalidateHealthTrends: async () => {} }))
vi.mock('@/lib/sqlite/cache', () => ({
  cachedFetch: async () => { await signals },
  cachedFetchToday: async (_k: string, _u: string, _t: number, set: (d: unknown) => void) => { await signals; set(battery) },
  readCacheSync: () => null, readTodayCacheSync: () => null, isBodyMetadataFresh: () => false,
}))
vi.mock('@/components/shell/user-timezone-provider', () => ({ useUserTimezone: () => 'Australia/Brisbane' }))
vi.mock('@/components/health/detail-hero', () => ({ usePageGradient: () => '', useHeroColorScheme: () => 'dark' }))
vi.mock('@/app/nutrition/use-estimated-meals', () => ({ useCountedEstimateRows: () => [] }))
vi.mock('@/components/ui/sheet', () => ({
  Sheet: ({ children }: { children: ReactNode }) => children,
  SheetContent: ({ children }: { children: ReactNode }) => children,
  SheetTitle: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {} } }))
vi.mock('../day-summary-card', () => ({ DaySummaryCard: () => null }))
vi.mock('../meal-backfill-section', () => ({ MealBackfillSection: () => null }))
vi.mock('../day-digest-card', () => ({ DayDigestCard: () => null }))
vi.mock('../day-read-through-section', () => ({ DayReadThroughSection: () => null }))
vi.mock('../day-trends-section', () => ({ DayTrendsSection: () => null }))
vi.mock('../wellness-section', () => ({
  WellnessSection: ({ scales, onScale }: { scales: Record<string, number>; onScale: (k: string, v: number) => void }) =>
    createElement('div', null, Object.entries(scales).map(([k, v]) =>
      createElement('button', { key: k, 'data-key': k, onClick: () => onScale(k, v) }, String(v)))),
}))

import { EndOfDayReview } from '../end-of-day-review'

let root: Root | null = null
let host: HTMLDivElement | null = null
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
const button = (match: (b: HTMLButtonElement) => boolean) => [...host!.querySelectorAll('button')].find(match)
const press = async (b: HTMLButtonElement | undefined) => { await act(async () => b!.click()); await settle() }
const scale = (key: string) => button(b => b.dataset.key === key)!

async function openOnWrapUp() {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root!.render(createElement(EndOfDayReview, {
    open: true, onClose: () => {}, mealTypes: [], logs: [], date: '2026-09-22', userId: 'u1',
    targets: null, dayBudgetKcal: null, onLogged: () => {},
  })))
  await settle()
  while (button(b => b.textContent === 'Next')) await press(button(b => b.textContent === 'Next'))
}
const save = async () => {
  await press(button(b => b.textContent === 'Save'))
  return { queued: queueMutation.mock.calls[0][0].payload, row: upsertDayCheckin.mock.calls[0][0] }
}

beforeEach(() => { saved = null; held = null; broken = false; signals = null; battery = null; upsertDayCheckin.mockClear(); queueMutation.mockClear() })
afterEach(() => { act(() => root?.unmount()); host?.remove(); vi.unstubAllGlobals() })

describe('the web end-of-day review', () => {
  it('queues only the tapped scale as answered and writes null locally for the rest', async () => {
    await openOnWrapUp()
    await press(scale('hydration'))
    const { queued, row } = await save()
    expect(queued.eveningAnswered).toEqual(['hydration'])
    expect(queued.mentalDrain).toBe(3)
    expect(row).toMatchObject({ hydration: 3, mentalDrain: null, physicalTiredness: null, barelyMoved: null, lateHeavyMeal: null })
    expect(row).not.toHaveProperty('eveningAnswered')
  })

  it('keeps a saved answer on a reopened day when another scale is changed', async () => {
    saved = { physicalTiredness: null, mentalDrain: 5, barelyMoved: null, hydration: null, lateHeavyMeal: null, soreMuscles: [], journal: null }
    await openOnWrapUp()
    expect(scale('mentalDrain').textContent).toBe('5')
    expect(scale('hydration').textContent).toBe('3')
    await press(scale('hydration'))
    const { queued, row } = await save()
    expect(queued.eveningAnswered).toEqual(['mentalDrain', 'hydration'])
    expect(row).toMatchObject({ mentalDrain: 5, hydration: 3, barelyMoved: null })
  })

  it('does not save until the saved day has loaded', async () => {
    let release = () => {}
    held = new Promise<void>(resolve => { release = resolve })
    saved = { physicalTiredness: null, mentalDrain: 5, barelyMoved: null, hydration: null, lateHeavyMeal: null, soreMuscles: [], journal: null }
    await openOnWrapUp()
    await press(button(b => b.textContent === 'Save'))
    expect(queueMutation).not.toHaveBeenCalled()
    release()
    await settle()
    expect((await save()).queued.eveningAnswered).toEqual(['mentalDrain'])
  })

  it('saves without waiting for the readings that fill in the unanswered scales', async () => {
    signals = new Promise<void>(() => {})
    saved = { physicalTiredness: null, mentalDrain: 5, barelyMoved: null, hydration: null, lateHeavyMeal: null, soreMuscles: [], journal: null }
    await openOnWrapUp()
    expect((await save()).queued.eveningAnswered).toEqual(['mentalDrain'])
  })

  it('a reading that arrives late fills in only the unanswered scales', async () => {
    let release = () => {}
    signals = new Promise<void>(resolve => { release = resolve })
    battery = { label: 'Drained', current: 10, drained: 80, unmeasured: false }
    await openOnWrapUp()
    await press(scale('mentalDrain'))
    const before = scale('physicalTiredness').textContent
    release()
    await settle()
    expect(scale('mentalDrain').textContent).toBe('3')
    expect(scale('physicalTiredness').textContent).not.toBe(before)
    expect((await save()).queued.eveningAnswered).toEqual(['mentalDrain'])
  })

  it('reads the server when the phone copy cannot be read, and can still save', async () => {
    broken = true
    const day = { physicalTiredness: null, mentalDrain: 5, barelyMoved: null, hydration: null, lateHeavyMeal: null, soreMuscles: [], journal: null }
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(day)))
    await openOnWrapUp()
    expect((await save()).queued.eveningAnswered).toEqual(['mentalDrain'])
  })
})
