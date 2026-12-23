/**
 * Other nutrients by day, and calories by meal slot (#4913). Both read live food logs only and say what was logged:
 * no target, no verdict. A nutrient a food has no stored value for is missing, never 0: a day's total is `null`
 * when no logged food had a value, and `logsWithValue` says how many of the day's logs did. A meal slot's average
 * is over the days that slot was logged, so a slot not logged on a day is not a 0 in the mean.
 */
export const NUTRIENT_KEYS = ['fibre', 'sugar', 'sodium', 'satFat'] as const
export type NutrientKey = (typeof NUTRIENT_KEYS)[number]

/** One local day's grouped sums as the database returns them: `null` sum means no log had a value. */
export interface DayNutrientRow {
  date: string
  logs: number
  fibreG: number | null; fibreLogs: number
  sugarG: number | null; sugarLogs: number
  sodiumMg: number | null; sodiumLogs: number
  satFatG: number | null; satFatLogs: number
}

/** One local day and meal slot's calories (per-serving kcal times the logged quantity). */
export interface SlotDayRow { date: string; slotId: string; name: string; sortOrder: number; kcal: number }

export interface NutrientValue { total: number | null; logsWithValue: number }
export interface NutrientDay { date: string; logs: number; fibre: NutrientValue; sugar: NutrientValue; sodium: NutrientValue; satFat: NutrientValue }
/** `slotId` is what tells two slots of one name apart (#5056); an older server's answer has none. */
export interface SlotAverage { slotId: string; name: string; avgKcal: number; days: number }
export interface NutrientDaysResult { days: NutrientDay[]; slots: SlotAverage[] }

const round1 = (n: number) => Math.round(n * 10) / 10
const value = (total: number | null, logs: number): NutrientValue => ({
  total: total !== null && Number.isFinite(total) && logs > 0 ? round1(total) : null,
  logsWithValue: logs > 0 ? logs : 0,
})

/** Every local day from `from` to `to` (YYYY-MM-DD, inclusive), oldest first, a day with no log as an empty day. */
export function nutrientDays(rows: readonly DayNutrientRow[], dates: readonly string[]): NutrientDay[] {
  const byDate = new Map(rows.map(r => [r.date, r]))
  return dates.map((date): NutrientDay => {
    const r = byDate.get(date)
    if (!r) return { date, logs: 0, fibre: value(null, 0), sugar: value(null, 0), sodium: value(null, 0), satFat: value(null, 0) }
    return {
      date, logs: r.logs,
      fibre: value(r.fibreG, r.fibreLogs), sugar: value(r.sugarG, r.sugarLogs),
      sodium: value(r.sodiumMg, r.sodiumLogs), satFat: value(r.satFatG, r.satFatLogs),
    }
  })
}

/** Per meal slot, the mean of its daily calories over the days it was logged. Slots in the person's own order. */
export function slotAverages(rows: readonly SlotDayRow[]): SlotAverage[] {
  const bySlot = new Map<string, { name: string; sortOrder: number; sum: number; days: Set<string> }>()
  for (const r of rows) {
    if (!Number.isFinite(r.kcal)) continue
    const s = bySlot.get(r.slotId) ?? { name: r.name, sortOrder: r.sortOrder, sum: 0, days: new Set<string>() }
    s.sum += r.kcal
    s.days.add(r.date)
    bySlot.set(r.slotId, s)
  }
  return [...bySlot.entries()]
    .sort(([, a], [, b]) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map(([slotId, s]) => ({ slotId, name: s.name, avgKcal: Math.round(s.sum / s.days.size), days: s.days.size }))
}
