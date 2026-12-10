import { isPartialNight } from '../health/partial-night'




export interface MetricRow {
  date: string
  [field: string]: string | number | null
}

export interface MetricSpec {
  field: string
  label: string
  unit?: string
  
  dp?: number
  
  note?: string
}

export interface MetricGroup {
  title: string
  specs: MetricSpec[]
}

export interface MetricReading {
  label: string
  value: string
  
  asOf: string
  note?: string
}

export interface ReadingGroup {
  title: string
  readings: MetricReading[]
}


/** The overview group for the scale figures that are fixed ratios of weight, height, age and sex. */
export const ESTIMATED_GROUP_TITLE = 'Estimated from weight, height, age and sex'

export const METRIC_GROUPS: MetricGroup[] = [
  {
    title: 'Body composition',
    specs: [
      { field: 'weightKg', label: 'Weight', unit: 'kg', dp: 1 },
      { field: 'bodyFatPct', label: 'Body fat', unit: '%', dp: 1 },
    ],
  },
  {
    title: 'Vitals',
    specs: [
      { field: 'restingHeartRate', label: 'Resting heart rate', unit: 'bpm' },
      { field: 'hrvMs', label: 'HRV', unit: 'ms' },
      { field: 'spo2Pct', label: 'Blood oxygen', unit: '%' },
    ],
  },
  // #3770: the scale works these out from weight, height, age and sex, not from its impedance
  // reading, so they are grouped as estimates and never listed beside the measured figures.
  {
    title: ESTIMATED_GROUP_TITLE,
    specs: [
      { field: 'skeletalMusclePct', label: 'Skeletal muscle', unit: '%', dp: 1 },
      { field: 'muscleMassKg', label: 'Muscle mass', unit: 'kg', dp: 1 },
      { field: 'fatFreeMassKg', label: 'Fat-free mass', unit: 'kg', dp: 1 },
      { field: 'bodyWaterPct', label: 'Body water', unit: '%', dp: 1 },
      { field: 'boneMassKg', label: 'Bone mass', unit: 'kg', dp: 1 },
      { field: 'proteinPct', label: 'Protein', unit: '%', dp: 1 },
      { field: 'subcutaneousFatPct', label: 'Subcutaneous fat', unit: '%', dp: 1 },
      { field: 'visceralFatIndex', label: 'Visceral fat index', dp: 1 },
      {
        field: 'bmrKcal',
        label: 'Resting rate',
        unit: 'kcal',
        note: 'estimated by the scale — a lab-measured one, if you have had one, is under Tests and scans',
      },
      { field: 'metabolicAge', label: 'Metabolic age', unit: 'years' },
    ],
  },
  {
    title: 'Daily movement',
    specs: [
      { field: 'steps', label: 'Steps' },
      { field: 'distanceKm', label: 'Distance', unit: 'km', dp: 1 },
    ],
  },
]


/** Sets one figure as text. The default is the web's: `dp` places, or a rounded whole number with
 *  thousands separators, then the unit. A client that words figures differently passes its own. */
export type ValueFormatter = (value: number, spec: MetricSpec) => string

export function latestReading(
  rows: MetricRow[],
  spec: MetricSpec,
  formatValue: ValueFormatter = format,
): MetricReading | null {
  let best: { value: number; date: string } | null = null
  for (const row of rows) {
    const raw = row[spec.field]
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue
    if (!best || row.date > best.date) best = { value: raw, date: row.date }
  }
  if (!best) return null
  return {
    label: spec.label,
    value: formatValue(best.value, spec),
    asOf: best.date,
    note: spec.note,
  }
}


export function readingGroups(
  rows: MetricRow[],
  groups: MetricGroup[] = METRIC_GROUPS,
  formatValue: ValueFormatter = format,
): ReadingGroup[] {
  return groups
    .map(g => ({
      title: g.title,
      readings: g.specs.map(s => latestReading(rows, s, formatValue)).filter((r): r is MetricReading => r !== null),
    }))
    .filter(g => g.readings.length > 0)
}

/** One metric's newest real value and the day it was taken. */
export interface LatestValue {
  value: number
  date: string
}

/**
 * The year of body rows the profile overview used to download, cut down to what `readingGroups`
 * reads (#4481). `window` holds the rows from `windowFrom` on whole, because the phone lays its own
 * newest rows over them by date and a local row can hide a field the server row had. `older` holds,
 * per metric, the newest real value dated before `windowFrom`: all that is ever read of the rest of
 * the year. `bodyFat` is the figure a screen displays (the corrected one where a calibration
 * applied), not the raw reading.
 */
export interface MeasuredLatest {
  windowFrom: string
  window: MetricRow[]
  older: Record<string, LatestValue>
}

/** The row fields the overview reads, by the name a row carries them under. */
export const OVERVIEW_FIELDS: string[] = [
  ...new Set(METRIC_GROUPS.flatMap(g => g.specs.map(s => (s.field === 'bodyFatPct' ? 'bodyFat' : s.field)))),
]

function displayedField(row: MetricRow, field: string): number | null {
  const raw = field === 'bodyFat' ? (row.bodyFatCorrected ?? row.bodyFat) : row[field]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

/** Cuts a year of rows (any order) down to a `MeasuredLatest`. The server calls it. */
export function measuredLatest(rows: MetricRow[], windowFrom: string): MeasuredLatest {
  const older: Record<string, LatestValue> = {}
  for (const row of rows) {
    if (row.date >= windowFrom) continue
    for (const field of OVERVIEW_FIELDS) {
      const value = displayedField(row, field)
      if (value === null) continue
      const best = older[field]
      if (!best || row.date > best.date) older[field] = { value, date: row.date }
    }
  }
  return { windowFrom, window: rows.filter(r => r.date >= windowFrom), older }
}

/**
 * Rows `readingGroups` reads to the same answer as over the full year: the window rows, and one
 * sparse row per day that holds some metric's newest older value. The phone calls it.
 */
export function rowsFromMeasuredLatest(latest: MeasuredLatest): MetricRow[] {
  const byDate = new Map<string, MetricRow>()
  for (const [field, { value, date }] of Object.entries(latest.older)) {
    const row = byDate.get(date) ?? { date }
    row[field] = value
    byDate.set(date, row)
  }
  return [...byDate.values(), ...latest.window]
}

function format(value: number, spec: MetricSpec): string {
  const n = spec.dp == null ? Math.round(value).toLocaleString() : value.toFixed(spec.dp)
  return spec.unit ? `${n} ${spec.unit}` : n
}

export interface SleepNight {
  date: string
  durationHours: number | null
  efficiency: number | null
  
  sleepStart: string | null
  /** #3582: when sleep really began (an Oura Cloud night's first non-awake epoch). The bedtime average prefers it to the bed window. */
  onsetAt?: string | null
  lowestHeartRate: number | null
  respiratoryRate: number | null
  /** #2265: the owner's partial-night mark; such a night keeps its heart rate and breathing in the averages. */
  partialNightAt?: string | null
  /** #3600: the source says it did not record the whole night; the night counts as partial exactly as the owner's mark does. */
  recordingIncomplete?: boolean | null
}

export interface SleepAverages {
  nights: number
  durationHours: number | null
  efficiency: number | null
  
  bedtimeMinutes: number | null
  lowestHeartRate: number | null
  respiratoryRate: number | null
}

export function sleepAverages(nights: SleepNight[]): SleepAverages | null {
  if (nights.length === 0) return null
  // #2265 / #3600: a night marked partial, or one its source says it recorded incompletely (`isPartialNight`), keeps its physiology in the averages and loses its hours,
  // efficiency and bedtime. It is still a night, so it still counts in `nights`.
  const full = nights.filter(n => !isPartialNight(n))
  return {
    nights: nights.length,
    durationHours: mean(full.map(n => n.durationHours)),
    efficiency: mean(full.map(n => n.efficiency)),
    bedtimeMinutes: circularMeanMinutes(full.map(n => n.onsetAt ?? n.sleepStart)),
    lowestHeartRate: mean(nights.map(n => n.lowestHeartRate)),
    respiratoryRate: mean(nights.map(n => n.respiratoryRate)),
  }
}

function mean(values: (number | null)[]): number | null {
  const real = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  if (real.length === 0) return null
  return real.reduce((a, b) => a + b, 0) / real.length
}


export function circularMeanMinutes(instants: (string | null)[], minutesOfDay?: (iso: string) => number | null): number | null {
  const toMinutes = minutesOfDay ?? defaultMinutesOfDay
  const angles: number[] = []
  for (const iso of instants) {
    if (!iso) continue
    const m = toMinutes(iso)
    if (m == null || !Number.isFinite(m)) continue
    angles.push((m / 1440) * 2 * Math.PI)
  }
  if (angles.length === 0) return null
  const x = angles.reduce((a, t) => a + Math.cos(t), 0) / angles.length
  const y = angles.reduce((a, t) => a + Math.sin(t), 0) / angles.length
  if (Math.hypot(x, y) < 1e-9) return null
  const theta = Math.atan2(y, x)
  const minutes = ((theta / (2 * Math.PI)) * 1440 + 1440) % 1440
  return minutes
}


function defaultMinutesOfDay(iso: string): number | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}


export function clockFromMinutes(minutes: number): string {
  const m = Math.round(minutes) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
