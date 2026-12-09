import type { ModelMessage } from 'ai'
import type { ChartArgs, ChartOutput } from '@trainingai/shared/coach/widgets'
import { WIDGET_TOOL_NAMES } from '@trainingai/shared/coach/widgets'
import { formatDateDisplay, isCalendarDate, type DateDisplayStyle } from '@trainingai/shared/date-utils'

/**
 * #4406. A chart shows only numbers a tool returned in the same turn.
 *
 * The model writes a chart's `labels` and `data` itself, and a mis-copied or invented point looked as
 * measured as the charts the app draws. `renderChart` now runs this against the tool results the SDK
 * hands `execute` (`options.messages`: the conversation so far plus every step of this call, see
 * `stepInputMessages` in `ai/dist/index.js`). A value with no source is refused as a tool error the
 * model reads, so it either reads first or answers in words.
 *
 * "Same turn" is everything after the last user message: the question that started this reply, and
 * the read results that came in answering it. A number read in an earlier turn is not sourced here;
 * the model reads it again.
 */

/** The reading tools' names for plain-words source lines. A tool not listed reads as "your data". */
const SOURCE_WORDS: Record<string, string> = {
  getWorkoutsByExercise: 'your logged sets',
  getRecoveryData: 'your recovery data',
  getPersonalRecords: 'your personal records',
  getNutritionDay: 'your food log',
  getEnergyBalance: 'your energy balance',
  getDayCheckins: 'your check-ins',
  getReadinessExplanation: 'your readiness',
  getRecoveryVsPerformance: 'your recovery and training',
  getDayOfWeekTrends: 'your training by weekday',
  getPlateauReport: 'your strength trends',
  getProgressVsPast: 'your training history',
  getTrainingLoadRisk: 'your training load',
  getWorkoutHrTrends: 'your workout heart rate',
  getHrRecoveryProfile: 'your heart-rate recovery',
  getMilestones: 'your totals',
  getMealPlan: 'your meal plan',
  getExerciseContext: 'your exercise log',
  getGoalsAndInjuries: 'your goals',
  getProgramStructure: 'your program',
  findSwapCandidates: 'your exercise options',
}

/** Tools whose results are not data the person's numbers come from. */
const NOT_A_SOURCE = new Set<string>([...Object.keys(WIDGET_TOOL_NAMES), 'google_search'])

/** A field's unit from how the tool named it (`weightKg`, `hrvMs`, `restingHrBpm`). */
const KEY_UNITS: Array<[RegExp, string]> = [
  [/Kg$/, 'kg'],
  [/Kcal$/, 'kcal'],
  [/Pct$/, '%'],
  [/Ms$/, 'ms'],
  [/Bpm$/, 'bpm'],
  [/Hours$/, 'h'],
  [/[Tt]emp(erature)?(Deviation)?C$/, '°C'],
]

function unitForKey(key: string | null): string | null {
  if (!key) return null
  for (const [re, unit] of KEY_UNITS) if (re.test(key)) return unit
  return null
}

type Leaf = { value: number; tool: string; unit: string | null }

function collectLeaves(node: unknown, tool: string, key: string | null, unit: string | null, out: Leaf[]): void {
  if (typeof node === 'number') {
    if (Number.isFinite(node)) out.push({ value: node, tool, unit: unitForKey(key) ?? unit })
    return
  }
  if (Array.isArray(node)) {
    for (const item of node) collectLeaves(item, tool, key, unit, out)
    return
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>
    // A tool that says "unit: 'kg'" beside its numbers (getWorkoutsByExercise) names the unit of that row.
    const own = typeof obj.unit === 'string' && /^kg\b/i.test(obj.unit) ? 'kg' : unit
    for (const [k, v] of Object.entries(obj)) collectLeaves(v, tool, k, own, out)
  }
}

/** The read tools' JSON results since the last user message, in the order they were read. */
function readResultsThisTurn(messages: ModelMessage[]): Array<{ tool: string; value: unknown }> {
  let from = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') { from = i + 1; break }
  }
  const out: Array<{ tool: string; value: unknown }> = []
  for (const message of messages.slice(from)) {
    if (message.role !== 'tool' || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (part.type !== 'tool-result' || NOT_A_SOURCE.has(part.toolName)) continue
      const o = part.output as { type?: string; value?: unknown } | undefined
      // Only a JSON result carries numbers; an error or text result is not a source.
      if (o?.type === 'json' || o?.type === 'content') out.push({ tool: part.toolName, value: o.value })
    }
  }
  return out
}

/** The numbers the read tools returned since the last user message, in read order. */
export function numbersReadThisTurn(messages: ModelMessage[]): Leaf[] {
  const out: Leaf[] = []
  for (const r of readResultsThisTurn(messages)) collectLeaves(r.value, r.tool, null, null, out)
  return out
}

/**
 * #4412. A series is one field of one result.
 *
 * A "row set" is an array of objects in one tool result (`bodyMetrics[]`, `matches[]`), or an object
 * whose values are all objects (`records`, keyed by lift name; the key is the row's name). A row's
 * label is its `date` or `day` (an ISO day) or its `name`, `exerciseName`, `exercise` or `muscleName`.
 * A numeric field is a key whose value is a finite number in at least one row.
 */
type RowLabel = { date: string | null; name: string | null }
type Row = RowLabel & { fields: Record<string, number | null>; unit: string | null }
type RowSet = { tool: string; path: string; rows: Row[] }

const DATE_KEYS = ['date', 'day']
const NAME_KEYS = ['name', 'exerciseName', 'exercise', 'muscleName']
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function rowOf(obj: Record<string, unknown>, mapKey: string | null): Row {
  const dateRaw = DATE_KEYS.map(k => obj[k]).find((v): v is string => typeof v === 'string')
  const date = dateRaw && ISO_DAY.test(dateRaw) && isCalendarDate(dateRaw) ? dateRaw : null
  const nameRaw = NAME_KEYS.map(k => obj[k]).find((v): v is string => typeof v === 'string' && v.trim() !== '')
  const fields: Record<string, number | null> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number' && Number.isFinite(v)) fields[k] = v
    else if (v === null || v === undefined) fields[k] = null
  }
  return { date, name: nameRaw ?? mapKey, fields, unit: typeof obj.unit === 'string' && /^kg\b/i.test(obj.unit) ? 'kg' : null }
}

/** Every row set in a result, found by walking it. A nested array (a row's own list of sets) is its own
 *  row set only when its elements are objects; an array of numbers is never rows. */
function rowSetsIn(node: unknown, tool: string, path: string, out: RowSet[]): void {
  if (Array.isArray(node)) {
    if (node.length >= 2 && node.every(isPlainObject)) {
      out.push({ tool, path, rows: node.map(o => rowOf(o as Record<string, unknown>, null)) })
    }
    node.forEach((item, i) => rowSetsIn(item, tool, `${path}[${i}]`, out))
    return
  }
  if (!isPlainObject(node)) return
  const entries = Object.entries(node)
  if (entries.length >= 2 && entries.every(([, v]) => isPlainObject(v))) {
    out.push({ tool, path, rows: entries.map(([k, v]) => rowOf(v as Record<string, unknown>, k)) })
  }
  for (const [k, v] of entries) rowSetsIn(v, tool, path ? `${path}.${k}` : k, out)
}

function rowSetsReadThisTurn(messages: ModelMessage[]): RowSet[] {
  const out: RowSet[] = []
  for (const r of readResultsThisTurn(messages)) rowSetsIn(r.value, r.tool, '', out)
  return out
}

/** The ways a row's date may be written on a chart: the ISO day, and what the app's date helper makes of it. */
const DISPLAY_STYLES: DateDisplayStyle[] = ['short', 'long', 'weekday', 'weekday-date', 'weekday-date-long']
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

function labelMatchesDate(label: string, date: string): boolean {
  const l = tidy(label)
  if (l.replace(/\//g, '-') === date) return true
  return DISPLAY_STYLES.some(style => tidy(formatDateDisplay(date, style)) === l)
}

/** One series matched to one field of one row set: which rows, and how the labels were read. */
type SeriesMatch = { set: RowSet; field: string; rows: Row[]; by: 'date' | 'name' }

/** Rows of the set that have a value for the field, in the order they were read. A row with no value is
 *  skipped, and the chart's labels skip it too. */
function valued(set: RowSet, field: string): Row[] {
  return set.rows.filter(r => typeof r.fields[field] === 'number')
}

/** Every way `data` is the values of `field` in a contiguous run of valued rows, forward or reversed. */
function runsFor(set: RowSet, field: string, data: number[]): Row[][] {
  const rows = valued(set, field)
  const found: Row[][] = []
  for (const dir of [rows, [...rows].reverse()]) {
    for (let s = 0; s + data.length <= dir.length; s++) {
      const run = dir.slice(s, s + data.length)
      if (run.every((r, i) => sameAtPrecision(data[i], r.fields[field] as number))) found.push(run)
    }
  }
  return found
}

const labelsFit = (labels: string[], run: Row[]): 'date' | 'name' | null => {
  if (run.every((r, i) => r.date != null && labelMatchesDate(labels[i], r.date))) return 'date'
  if (run.every((r, i) => r.name != null && tidy(labels[i]) === tidy(r.name))) return 'name'
  return null
}

type SeriesVerdict =
  | { ok: true; matches: SeriesMatch[] }
  | { ok: false; valuesMatchedARow: boolean }

/** Each dataset must be one field of one row set, and all datasets the same rows. */
function matchSeries(chart: ChartArgs, sets: RowSet[]): SeriesVerdict {
  let valuesMatchedARow = false
  for (const set of sets) {
    const fields = [...new Set(set.rows.flatMap(r => Object.keys(r.fields)))]
    const perDataset = chart.datasets.map(d => {
      const out: SeriesMatch[] = []
      for (const field of fields) {
        for (const run of runsFor(set, field, d.data)) {
          valuesMatchedARow = true
          const by = labelsFit(chart.labels, run)
          if (by) out.push({ set, field, rows: run, by })
        }
      }
      return out
    })
    if (perDataset.some(m => m.length === 0)) continue
    // The same rows for every series: take the first run of the first series that every other series also has.
    for (const first of perDataset[0]) {
      const rest = perDataset.slice(1).map(ms => ms.find(m => m.by === first.by && m.rows.every((r, i) => r === first.rows[i])))
      if (rest.every(Boolean)) return { ok: true, matches: [first, ...(rest as SeriesMatch[])] }
    }
  }
  return { ok: false, valuesMatchedARow }
}

/**
 * #4412 item 3. A bar or pie of a handful of single figures.
 *
 * A figure is one numeric field of one object in one result, reached by object keys, by the keys of a
 * map of objects (`records` by lift name), or through an array of exactly one row; never through an array
 * of several rows (that is a series, or it is refused). Its label must be one of:
 *   - the field's plain name (`proteinG` is "protein"; see `plainFieldName`) or the key as the tool spelled it,
 *   - a name carried by the object, by an object above it, or by the map key it sits under: a `name`,
 *     `exerciseName`, `exercise` or `muscleName` field (the lift's name).
 * Compared ignoring case and surrounding or repeated spaces, and nothing looser: "Bench" is not
 * "Barbell Bench Press". The labels must be distinct, and the figures must be one key across subjects
 * ("estimated1rm" of three lifts) or different fields of one object ("proteinG", "carbsG", "fatG" of `totals`).
 */
type Point = { tool: string; key: string; value: number; parent: object; subjects: string[]; unit: string | null }

function pointsIn(node: unknown, tool: string, above: string[], out: Point[]): void {
  if (Array.isArray(node)) {
    if (node.length === 1) pointsIn(node[0], tool, above, out)
    return
  }
  if (!isPlainObject(node)) return
  const own = NAME_KEYS.map(k => node[k]).filter((v): v is string => typeof v === 'string' && v.trim() !== '').map(tidy)
  const subjects = [...above, ...own]
  const entries = Object.entries(node)
  const unit = typeof node.unit === 'string' && /^kg\b/i.test(node.unit) ? 'kg' : null
  for (const [k, v] of entries) {
    if (typeof v === 'number' && Number.isFinite(v)) out.push({ tool, key: k, value: v, parent: node, subjects, unit })
  }
  const isMap = entries.length >= 1 && entries.every(([, v]) => isPlainObject(v))
  for (const [k, v] of entries) pointsIn(v, tool, isMap ? [...subjects, tidy(k)] : subjects, out)
}

function pointsReadThisTurn(messages: ModelMessage[]): Point[] {
  const out: Point[] = []
  for (const r of readResultsThisTurn(messages)) pointsIn(r.value, r.tool, [], out)
  return out
}

type ScalarVerdict = { ok: true; points: Point[][] } | { ok: false; valuesMatched: boolean }

function matchScalars(chart: ChartArgs, points: Point[]): ScalarVerdict {
  const labels = chart.labels.map(tidy)
  if (new Set(labels).size !== labels.length) return { ok: false, valuesMatched: false }
  let valuesMatched = false
  const chosen: Point[][] = []
  for (const dataset of chart.datasets) {
    const candidates = dataset.data.map((value, i) => points.filter(p => {
      if (!sameAtPrecision(value, p.value)) return false
      valuesMatched = true
      return p.subjects.includes(labels[i]) || tidy(plainFieldName(p.key)) === labels[i] || tidy(p.key) === labels[i]
    }))
    if (candidates.some(c => c.length === 0)) return { ok: false, valuesMatched }
    const groups: Array<(p: Point) => boolean> = [
      ...new Set(candidates.flat().map(p => p.key)),
    ].map(key => (p: Point) => p.key === key)
    for (const p of new Set(candidates.flat().map(c => c.parent))) groups.push(c => c.parent === p)
    const fit = groups.map(g => candidates.map(c => c.find(g))).find(pick => pick.every(Boolean))
    if (!fit) return { ok: false, valuesMatched }
    chosen.push(fit as Point[])
  }
  return { ok: true, points: chosen }
}

/** Numbers written in a piece of text: "Weight fell 4.2 kg in 2 weeks" has 4.2 and 2. Used on labels,
 *  where any digit run counts as written. */
function numbersIn(text: string): number[] {
  return (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number)
}

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?'
const DATE_WITH_MONTH = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}(?:,?\\s+\\d{4})?|\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\b${MONTH}\\s+\\d{4}`, 'gi')

/** A number written in a title or series name: its value, and how it was written. */
type Written = { value: number; whole: boolean; signed: boolean; text: string }

/** The numbers in a title or series name that read as a claim. A date written with a month name
 *  ("26 Nov to 8 Dec") or as `2026-12-08` is a date. A name is not a measurement: `5x5` and `5×5`,
 *  `1RM`, and letters ending in digits (`VO2`, `Q4`, `W49`, `m2`). Everything else is a claim, and that
 *  includes a number with its unit glued on ("5kg", "2wk", "12lbs", "80%"): "Weight fell 5kg" says the
 *  same thing as "Weight fell 5 kg". A sign counts only when it is not the hyphen of a range ("10-14"). */
function standaloneNumbersIn(text: string): Written[] {
  const bare = text
    .replace(/\d{4}[-/]\d{2}[-/]\d{2}/g, ' ')
    .replace(DATE_WITH_MONTH, ' ')
    .replace(/\d+[x×]\d+/giu, ' ')
    .replace(/(?<![\p{L}\p{N}.])\d+RM(?![\p{L}\p{N}])/gu, ' ')
    .replace(/\p{L}+\d+(?![\p{L}\p{N}.])/gu, ' ')
  const found: Written[] = []
  for (const m of bare.matchAll(/(?<![\p{N}.,])([-−+])?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)/gu)) {
    const digits = m[2].replace(/,/g, '')
    const negative = m[1] === '-' || m[1] === '−'
    found.push({ value: (negative ? -1 : 1) * Number(digits), whole: !digits.includes('.'), signed: m[1] !== undefined, text: m[0] })
  }
  return found
}

/** How many `renderChart` calls of this turn the check refused (their tool result is an error). */
export function refusedChartsThisTurn(messages: ModelMessage[]): number {
  let from = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') { from = i + 1; break }
  }
  let n = 0
  for (const message of messages.slice(from)) {
    if (message.role !== 'tool' || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (part.type !== 'tool-result' || part.toolName !== 'renderChart') continue
      const type = (part.output as { type?: string } | undefined)?.type
      if (type === 'error-text' || type === 'error-json') n++
    }
  }
  return n
}

/** Decimals a charted number was written with: 82.4 is one, 82 is none. */
function decimalsOf(n: number): number {
  const s = String(n)
  if (/e/i.test(s)) return 12
  const dot = s.indexOf('.')
  return dot < 0 ? 0 : s.length - dot - 1
}

/** 82.4 matches 82.43 (rounded to the chart's own precision); 82 does not match 83.4. */
function sameAtPrecision(charted: number, source: number): boolean {
  const half = 0.5 * 10 ** -decimalsOf(charted)
  return Math.abs(source - charted) <= half + 1e-9
}

export type ChartVerdict =
  | { ok: true; output: ChartOutput }
  | { ok: false; message: string }

const SHOWN_LIMIT = 8

/** Runs the check. `ok: false` carries the plain-words refusal the model reads. */
export function checkChart(chart: ChartArgs, messages: ModelMessage[]): ChartVerdict {
  const short = chart.datasets.filter(d => d.data.length !== chart.labels.length)
  if (short.length > 0) {
    return {
      ok: false,
      message:
        `This chart has ${chart.labels.length} labels but ${short.map(d => `"${d.label}" has ${d.data.length} values`).join(' and ')}. ` +
        'Every series needs exactly one value per label. Fix the lists and call it again, or answer in words.',
    }
  }

  const leaves = numbersReadThisTurn(messages)
  const missing: string[] = []
  for (const dataset of chart.datasets) {
    for (const value of dataset.data) {
      if (!leaves.some(l => sameAtPrecision(value, l.value)) && !missing.includes(String(value))) missing.push(String(value))
    }
  }

  // The title and the series names are model text under the same "checked" mark: a standalone number in
  // one is a claim. It passes when it is a result number, written in the labels, the number of labels
  // or the length of a series ("Last 7 days", "Top 3 lifts"); a series name may also number its series
  // ("Set 1"), which counts a position, not a measurement.
  const inLabels = chart.labels.flatMap(numbersIn)
  const counts = [chart.labels.length, ...chart.datasets.map(d => d.data.length)]
  // A number in a title or series name passes as a value a tool returned, a number written in the
  // labels, the count of labels or of a series' values, or a series' own place ("Set 2" on the second).
  // A count or a place is a bare whole number: "14.0" and "-14" claim a measurement, so they are not.
  const claim = (n: Written, place: number | null) =>
    leaves.some(l => sameAtPrecision(n.value, l.value)) ||
    (!n.signed && inLabels.includes(n.value)) ||
    (n.whole && !n.signed && (counts.includes(n.value) || n.value === place))
  const checks: Array<[string, number | null]> = [[chart.title ?? '', null], ...chart.datasets.map((d, i): [string, number] => [d.label, i + 1])]
  for (const [text, place] of checks) {
    for (const n of standaloneNumbersIn(text)) {
      if (!claim(n, place) && !missing.includes(n.text)) missing.push(n.text)
    }
  }

  if (missing.length > 0) {
    const shown = missing.slice(0, SHOWN_LIMIT).join(', ') + (missing.length > SHOWN_LIMIT ? `, and ${missing.length - SHOWN_LIMIT} more` : '')
    return {
      ok: false,
      message:
        `These values are not in any result you read: ${shown}. A chart may only show numbers exactly as a read tool returned them this turn, in its values, its title and its series names. ` +
        'Do not work out a sum, average or percentage yourself. Call the read tool for the data first and chart what it returns, or answer in words.',
    }
  }

  // #4412. Present is not enough: the series must be one field of one result, under that result's labels.
  const verdict = matchSeries(chart, rowSetsReadThisTurn(messages))
  if (!verdict.ok) {
    // A bar or pie of a handful of single figures (a lift's 1RM across lifts, one day's macros) is not a series.
    const scalars = chart.chartType === 'line' ? null : matchScalars(chart, pointsReadThisTurn(messages))
    if (scalars?.ok) {
      const tools = [...new Set(scalars.points.flat().map(p => p.tool))]
      const phrases = [...new Set(tools.map(t => SOURCE_WORDS[t] ?? 'your data'))]
      const names = [...new Set(scalars.points.flat().map(p => plainFieldName(p.key)))]
      const units = scalars.points.map(set => new Set(set.map(p => unitForKey(p.key) ?? p.unit)))
      const first = [...units[0]]
      const unit = units.every(u => u.size === 1) && first.length === 1 && first[0] && units.every(u => u.has(first[0]!)) ? first[0]! : undefined
      return {
        ok: true,
        output: {
          status: 'shown', checked: true,
          source: `From ${phrases.length > 3 ? 'your data' : phrases.join(' and ')}: ${names.slice(0, 3).join(' and ')}`,
          ...(unit ? { unit } : {}),
        },
      }
    }
    return refusal(verdict.valuesMatchedARow || (scalars != null && !scalars.ok && scalars.valuesMatched))
  }

  const { matches } = verdict
  const tool = matches[0].set.tool
  const fieldNames = matches.map(m => plainFieldName(m.field)).filter((n, i, all) => all.indexOf(n) === i)
  const dates = matches[0].rows.map(r => r.date).filter((d): d is string => d != null).sort()
  const range = dates.length === 0 ? null
    : dates[0] === dates[dates.length - 1] ? formatDateDisplay(dates[0])
    : `${formatDateDisplay(dates[0])} to ${formatDateDisplay(dates[dates.length - 1])}`
  // One unit only when every series reads in it; mixed or unnamed sources show none.
  const units = matches.map(m => new Set([unitForKey(m.field) ?? m.rows[0]?.unit].filter((u): u is string => !!u)))
  const common = [...units[0]].filter(u => units.every(set => set.has(u)))
  const unit = common.length === 1 ? common[0] : undefined
  return {
    ok: true,
    output: {
      status: 'shown', checked: true,
      source: `From ${SOURCE_WORDS[tool] ?? 'your data'}: ${fieldNames.slice(0, 3).join(' and ')}${range ? `, ${range}` : ''}`,
      ...(unit ? { unit } : {}),
    },
  }
}

function refusal(labelsWrong: boolean): ChartVerdict {
  return {
    ok: false,
    message: labelsWrong
      ? 'The labels do not match the rows these values come from. Use each row\'s own date or name, in the same order as the values. ' +
        'Chart what the tool returned as returned, or answer in words.'
      : 'These values are not one field of one tool result, in the order the tool returned them. A chart must show a single field ' +
        '(for example every `weightKg`) across consecutive rows of one result, with those rows\' dates or names as labels. ' +
        'Do not mix fields, skip rows in the middle, reorder or work anything out yourself. Chart what a tool returned as returned, or answer in words.',
  }
}

const FIELD_WORDS: Record<string, string> = { hrv: 'HRV', hr: 'heart rate', spo2: 'SpO2', ots: 'OTS', '1rm': '1RM', kcal: 'kcal' }

/** A field's plain name from how the tool spelled it: `restingHrBpm` is "resting heart rate", `weightKg` "weight". */
export function plainFieldName(key: string): string {
  const bare = key.replace(/(Kg|Kcal|Pct|Ms|Bpm|Hours|Minutes|Ml|G)$/, '').replace(/([Tt]emp(?:erature)?Deviation)C$/, '$1')
  const words = (bare || key).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').toLowerCase().split(' ')
  return words.map(w => FIELD_WORDS[w] ?? w).join(' ')
}
