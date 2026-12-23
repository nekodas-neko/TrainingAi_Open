import type { ModelMessage } from 'ai'
import type { ChartArgs, ChartOutput } from '@trainingai/shared/coach/widgets'
import { CHART_CHECK_NAME_MAX } from '@trainingai/shared/coach/widgets'
import { capitalize } from '@trainingai/shared/format/capitalize'
import { WIDGET_TOOL_NAMES } from '@trainingai/shared/coach/widgets'
import { isOmittedRead } from '@/lib/coach/stub-earlier-reads'
import { formatDateDisplay, isCalendarDate } from '@trainingai/shared/date-utils'
import {
  dateParts, labelNamesDay, labelNamesMonth, labelNamesWeekdayOf, monthYear, readLabel, tidy,
  ACCEPTED_DATE_FORMS, type DateParts, type LabelParts,
} from './chart-labels'
import {
  dayTypeWords, fieldNames, hasWord, labelNamesField, namesWithDigits, parentWords, plainFieldName, stripUnit, unitForKey,
  unitSpellings,
} from './chart-field-names'

/**
 * #4406, #4412. A chart shows only what the tools returned this turn, as they returned it.
 *
 * The model writes a chart's `labels` and `data` itself, and a mis-copied, reordered or invented point
 * looked as measured as the charts the app draws. `renderChart` runs this against the tool results the SDK
 * hands `execute` (`options.messages`: the conversation so far plus every step of this call, see
 * `stepInputMessages` in `ai/dist/index.js`). A chart passes when every number is in a result of this turn
 * and its series are one field of one result, in a stretch of rows under their own dates, months or names
 * (or its figures are single named fields of one result). Anything else is refused as a tool error the model
 * reads, so it either reads first, fixes the labels, or answers in words. Labels are read by
 * `chart-labels.ts`, field names by `chart-field-names.ts`.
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
  getTrendSeries: 'your figures',
  findSwapCandidates: 'your exercise options',
}

/** What a source line calls a row set: the tool's words, and for a trend series the bucket it is of ("your weekly figures"). */
function sourceWords(set: RowSet): string {
  if (set.tool === 'getTrendSeries' && set.bucket && Object.hasOwn(BUCKET_WORDS, set.bucket)) return `your ${BUCKET_WORDS[set.bucket]} figures`
  return SOURCE_WORDS[set.tool] ?? 'your data'
}
const BUCKET_WORDS: Record<string, string> = { day: 'daily', week: 'weekly', month: 'monthly' }

/** Tools whose results are not data the person's numbers come from. */
const NOT_A_SOURCE = new Set<string>([...Object.keys(WIDGET_TOOL_NAMES), 'google_search'])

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
  return readResultsIn(messages.slice(from))
}

function readResultsIn(messages: ModelMessage[]): Array<{ tool: string; value: unknown }> {
  const out: Array<{ tool: string; value: unknown }> = []
  for (const message of messages) {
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
 * A "row set" is an array of objects in one tool result (`bodyMetrics[]`, `matches[]`), or an object whose
 * object values are the rows (`records`, keyed by lift name; the key is the row's name). A row is labelled
 * by its `date` or `day` (an ISO day), its `period` (a month, `yyyy-MM`), or its name: `name`,
 * `exerciseName`, `exercise`, `muscleName`, `label` (a band) or `dayType`. A numeric field is a key whose
 * value is a finite number in at least one row.
 *
 * A series passes when its values are one field of one row set, in a stretch of rows that is contiguous
 * among the rows that have a value (forward or reversed), and its labels are those rows' own dates, months
 * or names. Rows with no value are skipped, and the labels skip them too. With two or more series the rows
 * are the ones where every charted field has a value. When rows carry a name beside a date, a date-labelled
 * stretch is the rows of one name. A series that fits more than one stretch of the rows by its labels is
 * refused as ambiguous.
 */
type Row = {
  date: string | null
  dp: DateParts | null
  period: { y: number; m: number } | null
  /** The name that labels the row (a weekday key, a band, a food), or the key of the map it came from. */
  name: string | null
  nameKey: string | null
  /** The thing the row is about, when the row carries a name beside its date: the lift, the muscle. */
  subject: string | null
  /** Which key the subject came from (`exerciseName`, `muscleName`), so a refusal can say "muscles". */
  subjectKey: string | null
  fields: Record<string, number | null>
  unit: string | null
}
type RowSet = {
  tool: string
  /** Which of this turn's read results it is in, so two results are told apart. */
  result: number
  path: string; key: string | null
  /** The name of the object the row set hangs from (a day type, a band, a lift) and the key that name was under. */
  owner: string | null; ownerKey: string | null
  rows: Row[]
  /** `getTrendSeries` only: the bucket its rows are of (`day`, `week`, `month`), as the result says. */
  bucket?: string
}

const DATE_KEYS = ['date', 'day']
const SUBJECT_KEYS = ['name', 'exerciseName', 'exercise', 'muscleName']
const NAME_KEYS = [...SUBJECT_KEYS, 'label', 'dayType']

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const firstString = (obj: Record<string, unknown>, keys: string[]): { key: string; value: string } | null => {
  for (const key of keys) {
    const v = obj[key]
    if (typeof v === 'string' && v.trim() !== '') return { key, value: v }
  }
  return null
}

function rowOf(obj: Record<string, unknown>, mapKey: string | null): Row {
  const dateRaw = DATE_KEYS.map(k => obj[k]).find((v): v is string => typeof v === 'string')
  const date = dateRaw && isCalendarDate(dateRaw) ? dateRaw.replace(/\//g, '-') : null
  const periodRaw = typeof obj.period === 'string' ? /^(\d{4})-(\d{2})$/.exec(obj.period) : null
  const named = firstString(obj, NAME_KEYS)
  const subject = firstString(obj, SUBJECT_KEYS)
  const fields: Record<string, number | null> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number' && Number.isFinite(v)) fields[k] = v
    else if (v === null || v === undefined) fields[k] = null
  }
  return {
    date, dp: date ? dateParts(date) : null,
    period: periodRaw ? { y: Number(periodRaw[1]), m: Number(periodRaw[2]) } : null,
    name: named?.value ?? mapKey, nameKey: named?.key ?? (mapKey != null ? 'key' : null),
    subject: subject?.value ?? null, subjectKey: subject?.key ?? null,
    fields,
    unit: typeof obj.unit === 'string' && /^kg\b/i.test(obj.unit) ? 'kg' : null,
  }
}

/** An object of objects: the object values are the rows, and the rest of it is text (`period: 'month'`). */
function isMapOfObjects(entries: Array<[string, unknown]>): boolean {
  return entries.filter(([, v]) => isPlainObject(v)).length >= 2 &&
    entries.every(([, v]) => isPlainObject(v) || typeof v === 'string' || v === null || typeof v === 'boolean')
}

/** Every row set in a result, found by walking it. A nested array (a row's own list of sets) is its own
 *  row set only when its elements are objects; an array of numbers is never rows. `owner` is the name of the
 *  object a row set hangs from (a band, a lift), kept so two sets with the same dates stay apart. */
function rowSetsIn(node: unknown, tool: string, result: number, path: string, key: string | null, owner: string | null, ownerKey: string | null, out: RowSet[]): void {
  if (Array.isArray(node)) {
    if (node.length >= 2 && node.every(isPlainObject)) {
      out.push({ tool, result, path, key, owner, ownerKey, rows: node.map(o => rowOf(o as Record<string, unknown>, null)) })
    }
    node.forEach((item, i) => rowSetsIn(item, tool, result, `${path}[${i}]`, key, owner, ownerKey, out))
    return
  }
  if (!isPlainObject(node)) return
  const entries = Object.entries(node)
  const named = firstString(node, NAME_KEYS)
  const here = named?.value ?? owner
  const hereKey = named ? named.key : ownerKey
  if (isMapOfObjects(entries)) {
    out.push({ tool, result, path, key, owner: here, ownerKey: hereKey, rows: entries.filter(([, v]) => isPlainObject(v)).map(([k, v]) => rowOf(v as Record<string, unknown>, k)) })
  }
  for (const [k, v] of entries) rowSetsIn(v, tool, result, path ? `${path}.${k}` : k, k, here, hereKey, out)
}

function rowSetsReadThisTurn(messages: ModelMessage[]): RowSet[] {
  const out: RowSet[] = []
  readResultsThisTurn(messages).forEach((r, i) => {
    const before = out.length
    rowSetsIn(r.value, r.tool, i, '', null, null, null, out)
    const bucket = r.tool === 'getTrendSeries' && isPlainObject(r.value) ? r.value.bucket : null
    if (typeof bucket === 'string') for (const set of out.slice(before)) set.bucket = bucket
  })
  return out
}

/** A stretch of rows a series may be, and how its labels were read. `classes` holds, for each series, the
 *  fields whose columns are identical (a field and its twin: the same values on every row); the series is
 *  any of them, and `fields` is the one it is named for. */
type By = 'date' | 'period' | 'name'
type Candidate = { set: RowSet; fields: string[]; classes: string[][]; rows: Row[]; by: By; signature: string }

type SeriesFailure =
  | { kind: 'values' }
  | { kind: 'labels' }
  | { kind: 'gaps' }
  | { kind: 'ambiguous'; owners?: string[] }
  | { kind: 'subjects'; names: string[]; muscles?: boolean }
  | { kind: 'apart'; names: string[]; muscles?: boolean }
  | { kind: 'too-many' }
  | { kind: 'series-name'; series: string; other: string }
type SeriesVerdict = { ok: true; match: Candidate } | { ok: false; failure: SeriesFailure }

const numericCache = new WeakMap<RowSet, string[]>()
const numericFields = (set: RowSet): string[] => {
  let hit = numericCache.get(set)
  if (!hit) {
    hit = [...new Set(set.rows.flatMap(r => Object.entries(r.fields).filter(([, v]) => typeof v === 'number').map(([k]) => k)))]
    numericCache.set(set, hit)
  }
  return hit
}

/** The numeric fields of a row set, grouped by identical column: fields that hold the same value on every
 *  row (and are empty on the same rows) cannot be told apart by their values, so they are tried once. */
const classCache = new WeakMap<RowSet, string[][]>()
function fieldClasses(set: RowSet): string[][] {
  let hit = classCache.get(set)
  if (!hit) {
    const byColumn = new Map<string, string[]>()
    for (const f of numericFields(set)) {
      const column = set.rows.map(r => r.fields[f] ?? '').join('|')
      byColumn.set(column, [...(byColumn.get(column) ?? []), f])
    }
    hit = [...byColumn.values()]
    classCache.set(set, hit)
  }
  return hit
}

/** Cheap test before any run is looked for: the data is in the field's column, in order, either way round. */
function inColumn(rows: Row[], field: string, data: number[]): boolean {
  const col = rows.map(r => r.fields[field]).filter((v): v is number => typeof v === 'number')
  for (const dir of [col, [...col].reverse()]) {
    let at = 0
    for (const v of dir) if (at < data.length && sameAtPrecision(data[at], v)) at++
    if (at === data.length) return true
  }
  return false
}

/** More ways of reading the series as fields than this, and the check says so rather than guess. */
const MAX_ASSIGNMENTS = 5000

/** One class of identical fields for each dataset: the combinations of the candidates. */
function assignments(perDataset: string[][][]): string[][][] {
  let out: string[][][] = [[]]
  for (const options of perDataset) out = out.flatMap(a => options.map(c => [...a, c]))
  return out
}

/** Rows with a date AND a name of more than one name are the rows of several subjects: a date-labelled
 *  series is the rows of one of them. Otherwise the whole set is one group. */
function subjectGroups(set: RowSet): Row[][] {
  const names = new Set(set.rows.filter(r => r.date && r.subject).map(r => tidy(r.subject as string)))
  if (names.size < 2) return [set.rows]
  const groups = new Map<string, Row[]>()
  for (const r of set.rows) {
    const k = r.subject ? tidy(r.subject) : ''
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  return [...groups.values()]
}

type Scan = { runs: Candidate[]; valuesMatched: boolean }

/** Every stretch of `rows` whose values are the datasets' data (one class of fields each) and whose labels fit.
 *  `seen` holds the signatures of the stretches found so far; with two there is nothing more to learn. */
function scan(set: RowSet, rows: Row[], classes: string[][], datas: number[][], labels: string[], parts: LabelParts[], tl: string[], seen: Set<string>, valuesOnly = false): Scan {
  const fields = classes.map(c => c[0])
  const joint = rows.filter(r => fields.every(f => typeof r.fields[f] === 'number'))
  const n = labels.length
  const out: Scan = { runs: [], valuesMatched: false }
  const fit = (run: Row[]): By | null => {
    if (run.every((r, i) => r.dp != null && labelNamesDay(parts[i], r.dp, set.bucket === 'week'))) return 'date'
    if (run.every((r, i) => r.period != null && labelNamesMonth(labels[i], r.period.y, r.period.m))) return 'period'
    if (run.every((r, i) => r.name != null && (tidy(r.name) === tl[i] ||
      (r.nameKey === 'dayType' && tl[i] === `${tidy(r.name)} day`) || labelNamesWeekdayOf(labels[i], r.name)))) return 'name'
    return null
  }
  // Each chart value is compared at its own precision; work that out once, not per row.
  const tol = datas.map(d => d.map(v => 0.5 * 10 ** -decimalsOf(v) + 1e-9))
  for (const reversed of [false, true]) {
    const dir = reversed ? [...joint].reverse() : joint
    const cols = fields.map(f => dir.map(r => r.fields[f] as number))
    for (let s = 0; s + n <= dir.length; s++) {
      let same = true
      for (let j = 0; same && j < cols.length; j++) {
        const col = cols[j]
        const data = datas[j]
        const t = tol[j]
        for (let i = 0; i < n; i++) {
          if (Math.abs(col[s + i] - data[i]) > t[i]) { same = false; break }
        }
      }
      if (!same) continue
      out.valuesMatched = true
      if (valuesOnly) continue
      const run = dir.slice(s, s + n)
      const by = fit(run)
      if (by) {
        const signature = signatureOf(set, run, by)
        out.runs.push({ set, fields, classes, rows: run, by, signature })
        seen.add(signature)
        if (seen.size > 1) return out
      }
    }
  }
  return out
}

const rowKey = (r: Row, by: By) => (by === 'date' ? r.date : by === 'period' ? `${r.period?.y}-${r.period?.m}` : r.name) ?? ''
const signatureOf = (set: RowSet, run: Row[], by: By) => `${by}|${set.owner ?? ''}|${run.map(r => `${tidy(r.subject ?? '')}@${rowKey(r, by)}`).join(',')}`

/** The one subject of a row set that each series name holds, all different, or null. A lift may be said
 *  without its equipment, unless another lift of the set has the same bare name. */
function seriesSubjects(chart: ChartArgs, names: string[]): string[] | null {
  const bare = (n: string) => n.replace(EQUIPMENT, '')
  const comparable: NameUniverse['subjects'] = names.flatMap(n => {
    const phrases = bare(n) !== n && names.filter(o => bare(o) === bare(n)).length === 1 ? [n, bare(n)] : [n]
    return phrases.map(phrase => ({ phrase, canon: n, shown: n, tools: new Set<string>() }))
  })
  const out: string[] = []
  for (const d of chart.datasets) {
    const said = [...new Set(subjectMentions(tidy(d.label), comparable).map(m => m.canon))]
    if (said.length !== 1 || out.includes(said[0])) return null
    out.push(said[0])
  }
  return out
}

/**
 * #5063. Several muscles or lifts in one chart: each series is one subject's rows of the SAME field of one
 * row set, under the same dates, and its name says which subject it is. So every value is still checked
 * against the row with that subject and that date. A date is left out only where one of them has a row with
 * no value; a date one of them has no row for at all means their dates differ.
 */
function alignedRuns(chart: ChartArgs, set: RowSet, groups: Row[][], perDataset: string[][][], parts: LabelParts[], tl: string[]): Candidate[] {
  if (chart.datasets.length < 2 || groups.length < 2) return []
  const bySubject = new Map(groups.flatMap(g => (g[0].subject ? [[tidy(g[0].subject), g] as const] : [])))
  const subjects = seriesSubjects(chart, [...bySubject.keys()])
  if (!subjects) return []
  const picked = subjects.map(s => bySubject.get(s)!)
  const dates = picked.map(g => g.map(r => r.date).filter((d): d is string => d != null))
  // Two rows of one subject on one date leave no single row to check a value against.
  if (dates.some(d => new Set(d).size !== d.length)) return []
  const out: Candidate[] = []
  for (const cls of perDataset[0].filter(c => perDataset.every(options => options.includes(c)))) {
    const field = cls[0]
    const valued = picked.map(g => new Set(g.filter(r => typeof r.fields[field] === 'number').map(r => r.date)))
    const joint = picked.map(g => g.filter(r => r.date != null && valued.every(v => v.has(r.date))))
    const runs = joint.map((rows, i) =>
      scan(set, rows, [cls], [chart.datasets[i].data], chart.labels, parts, tl, new Set()).runs.filter(c => c.by !== 'name'))
    const keys = (c: Candidate) => c.rows.map(r => rowKey(r, c.by)).join(',')
    for (const first of runs[0]) {
      const same = runs.map(options => options.find(c => c.by === first.by && keys(c) === keys(first)))
      if (!same.every((c): c is Candidate => c != null)) continue
      const charted = first.rows.map(r => r.date as string).sort()
      const inSpan = dates.map(d => d.filter(x => x >= charted[0] && x <= charted[charted.length - 1]))
      if (inSpan.some(own => inSpan.some(other => other.some(d => !own.includes(d))))) continue
      out.push({
        set, by: first.by, rows: same.flatMap(c => c.rows),
        fields: subjects.map(() => field), classes: subjects.map(() => cls),
        signature: `${first.by}|${set.owner ?? ''}|${[...subjects].sort().join('+')}@${keys(first)}`,
      })
    }
  }
  return out
}

const plainLength = (c: Candidate, fields: string[]) => fields.map(f => plainFieldName(f, c.set.key) ?? '').join().length

/** Each dataset must be one field of one row set, and all datasets the same rows. */
function matchSeries(chart: ChartArgs, sets: RowSet[]): SeriesVerdict {
  const labels = chart.labels
  if (labels.length === 0) return { ok: false, failure: { kind: 'values' } }
  const parts = labels.map(readLabel)
  const tl = labels.map(tidy)
  const datas = chart.datasets.map(d => d.data)
  const found: Candidate[] = []
  const aligned: Candidate[] = []
  let valuesMatched = false
  let mixed: string[] | null = null
  let gaps = false
  let apart: string[] | null = null
  let tooMany = false
  let muscles = false
  const seen = new Set<string>()

  for (const set of sets) {
    const classes = fieldClasses(set)
    const perDataset = chart.datasets.map(d => classes.filter(c => inColumn(set.rows, c[0], d.data)))
    if (perDataset.some(c => c.length === 0)) continue
    if (perDataset.reduce((n, c) => n * c.length, 1) > MAX_ASSIGNMENTS) { tooMany = true; continue }
    const groups = subjectGroups(set)
    aligned.push(...alignedRuns(chart, set, groups, perDataset, parts, tl))
    const before: boolean = valuesMatched
    for (const picked of assignments(perDataset)) {
      if (seen.size > 1) break
      for (const group of groups) {
        const r = scan(set, group, picked, datas, labels, parts, tl, seen)
        valuesMatched ||= r.valuesMatched
        // Name labels run over the rows as the result has them, never within one subject's share of them.
        found.push(...r.runs.filter(c => groups.length === 1 || c.by !== 'name'))
      }
      if (groups.length > 1) {
        const whole = scan(set, set.rows, picked, datas, labels, parts, tl, seen)
        valuesMatched ||= whole.valuesMatched
        found.push(...whole.runs.filter(c => c.by === 'name'))
        if (whole.runs.some(c => c.by !== 'name')) { mixed = [...new Set(set.rows.map(r => r.subject).filter((n): n is string => !!n))]; muscles = set.rows.some(r => r.subjectKey === 'muscleName') }
      }
    }
    // Each series is a stretch of this array's rows by itself, but not the same stretch: different empty days,
    // or (when the array holds the rows of several subjects) the rows of different subjects.
    if (!valuesMatched && before === valuesMatched && chart.datasets.length > 1) {
      const fitting = chart.datasets.map(d => groups.flatMap((g, gi) =>
        classes.some(c => scan(set, g, [c], [d.data], labels, parts, tl, seen, true).valuesMatched) ? [gi] : []))
      if (fitting.every(f => f.length > 0)) {
        const together = fitting[0].some(gi => fitting.every(f => f.includes(gi)))
        if (groups.length > 1 && !together) { apart = [...new Set(fitting.flat().map(gi => groups[gi][0].subject).filter((n): n is string => !!n))]; muscles = set.rows.some(r => r.subjectKey === 'muscleName') }
        else gaps = true
      }
    }
  }

  if (found.length === 0 && aligned.length === 0) {
    if (mixed) return { ok: false, failure: { kind: 'subjects', names: mixed, muscles } }
    if (apart) return { ok: false, failure: { kind: 'apart', names: apart, muscles } }
    if (gaps) return { ok: false, failure: { kind: 'gaps' } }
    if (tooMany) return { ok: false, failure: { kind: 'too-many' } }
    return { ok: false, failure: { kind: valuesMatched ? 'labels' : 'values' } }
  }

  // The labels must fit exactly one stretch of rows. The same rows found in two arrays are one stretch.
  // Equal values under two day types (the same meals on a training day and a rest day) are told apart by
  // the day type the title or a series name says.
  let pool = aligned.length > 0 ? aligned : found
  if (new Set(pool.map(c => c.signature)).size > 1) {
    const said = [chart.title ?? '', ...chart.datasets.map(d => d.label)].map(tidy)
    const named = pool.filter(c => c.set.ownerKey === 'dayType' && c.set.owner != null &&
      dayTypeWords(c.set.owner).some(w => said.some(t => hasWord(t, w))))
    if (named.length > 0 && new Set(named.map(c => c.signature)).size === 1) pool = named
    else {
      const owners = pool.every(c => c.set.ownerKey === 'dayType' && c.set.owner != null) ? [...new Set(pool.map(c => c.set.owner as string))] : undefined
      return { ok: false, failure: { kind: 'ambiguous', owners } }
    }
  }

  // Equal values in two arrays (`overnightHrvMs` and `hrvMs`), or in two fields of one (a constant): the series
  // name picks the field, else the plainer name.
  const resolved = pool.map(c => {
    const fields = c.classes.map((cls, i) =>
      cls.find(f => labelNamesField(chart.datasets[i].label, f, c.set.key, null)) ??
      [...cls].sort((a, b) => (plainFieldName(a, c.set.key) ?? '').length - (plainFieldName(b, c.set.key) ?? '').length)[0])
    const score = fields.reduce((n, f, i) => n + (labelNamesField(chart.datasets[i].label, f, c.set.key, null) ? 1 : 0), 0)
    return { c: { ...c, fields }, score }
  })
  const best = resolved.sort((a, b) => b.score - a.score || plainLength(a.c, a.c.fields) - plainLength(b.c, b.c.fields))[0].c

  // A series named for another field of the same rows is a wrong name, not a label. A field with the same
  // values on every row (its class) is not another field: either name is true.
  const others = numericFields(best.set)
  for (let i = 0; i < chart.datasets.length; i++) {
    const series = chart.datasets[i].label
    if (best.classes[i].some(f => labelNamesField(series, f, best.set.key, null))) continue
    const other = others.find(g => !best.classes[i].includes(g) && labelNamesField(series, g, best.set.key, null))
    if (other) return { ok: false, failure: { kind: 'series-name', series, other: plainFieldName(other, best.set.key) ?? other } }
  }
  return { ok: true, match: best }
}

/**
 * #4412 item 3. A bar or pie of a handful of single figures.
 *
 * A figure is one numeric field of one object in one result, reached by object keys, by the keys of a
 * map of objects (`records` by lift name), or through an array of exactly one row; never through an array
 * of several rows (that is a series, or it is refused). Its label must be one of:
 *   - the field's plain name (`proteinG` is "protein"), a synonym ("calories in"), or the key as the tool
 *     spelled it, with the field's own unit after it ("Protein (g)"),
 *   - a name carried by the object, by an object above it, or by the map key it sits under: a `name`,
 *     `exerciseName`, `exercise` or `muscleName` field (the lift's name), with the unit likewise.
 * Compared ignoring case and surrounding or repeated spaces, and nothing looser: "Bench" is not
 * "Barbell Bench Press". The labels must be distinct, and the figures must be one key across subjects
 * ("estimated1rm" of three lifts) or different fields of one object ("proteinG", "carbsG", "fatG" of `totals`).
 *
 * When the same field also exists under another object of the result (`proteinG` of `totals` and of
 * `targets`), the label or the series name must carry the plain word of the object it is from ("Eaten",
 * "Target"), and not the word of the other one. The source line prints it.
 */
type Point = {
  tool: string; result: number; key: string; value: number; parent: object; parentKey: string | null
  subjects: string[]; unit: string | null; fromMap: boolean
  /** The words for the object this figure sits under ("eaten", "this month", "training day"), or none. */
  words: string[]
  /** The day type of a row of a result told apart by it (the meal plan's variants), lower-cased. */
  dayType: string | null
}

type PointContext = { period: string | null; rowWords: string[] | null; dayType: string | null }

function pointsIn(node: unknown, tool: string, result: number, above: string[], parentKey: string | null, fromMap: boolean, ctx: PointContext, out: Point[]): void {
  if (Array.isArray(node)) {
    if (node.length === 1) pointsIn(node[0], tool, result, above, parentKey, fromMap, ctx, out)
    // A few rows told apart by their day type (training day, rest day): each one is a figure's object, named by it.
    else if (node.length > 1 && node.every(el => isPlainObject(el) && typeof el.dayType === 'string')) {
      for (const el of node as Array<Record<string, unknown>>) {
        pointsIn(el, tool, result, above, parentKey, false, { ...ctx, rowWords: dayTypeWords(el.dayType as string), dayType: tidy(el.dayType as string) }, out)
      }
    }
    return
  }
  if (!isPlainObject(node)) return
  const own = NAME_KEYS.map(k => node[k]).filter((v): v is string => typeof v === 'string' && v.trim() !== '').map(tidy)
  const subjects = [...above, ...own]
  const entries = Object.entries(node)
  const unit = typeof node.unit === 'string' && /^kg\b/i.test(node.unit) ? 'kg' : null
  // The period a result names itself ("month"): the words for `current` and `past` follow it.
  const period = typeof node.period === 'string' && /^[a-z]+$/i.test(node.period) ? node.period.toLowerCase() : ctx.period
  const words = ctx.rowWords && ctx.rowWords.length > 0 ? ctx.rowWords : parentWords(parentKey, period)
  for (const [k, v] of entries) {
    if (typeof v === 'number' && Number.isFinite(v)) out.push({ tool, result, key: k, value: v, parent: node, parentKey, subjects, unit, fromMap, words, dayType: ctx.dayType })
  }
  const isMap = isMapOfObjects(entries)
  for (const [k, v] of entries) {
    // The key of a map of objects is the row's name (a lift), unless it is a word for the object itself
    // (`current` and `past`, `morning` and `evening`): then it is a parent, and the figure says which.
    const keyed = isMap && isPlainObject(v) && parentWords(k).length === 0
    pointsIn(v, tool, result, keyed ? [...subjects, tidy(k)] : subjects, k, keyed, { period, rowWords: null, dayType: null }, out)
  }
}

function pointsReadThisTurn(messages: ModelMessage[]): Point[] {
  const out: Point[] = []
  readResultsThisTurn(messages).forEach((r, i) => pointsIn(r.value, r.tool, i, [], null, false, { period: null, rowWords: null, dayType: null }, out))
  return out
}

type ScalarFailure = { kind: 'labels' | 'values' } | { kind: 'parent'; field: string; words: string[]; right: string | null; wrong: string | null }
type ScalarVerdict = { ok: true; points: Point[][] } | { ok: false; failure: ScalarFailure }

/** The figures of the same field under another object of the result, when they are not all the same
 *  number as this one: only then is the object's word needed (equal under both, either word is true). */
function differingSiblings(p: Point, all: Point[]): Point[] {
  if (p.fromMap) return []
  const siblings = all.filter(q => q.result === p.result && q.key === p.key && q.parent !== p.parent && !q.fromMap)
  return siblings.every(q => q.value === p.value) ? [] : siblings
}

/** The word the chart's own text gives a figure's parent: found in its label or its series name. A word
 *  that is part of the figure's own name (a food called "Target brand bar") is the name's, not a parent's. */
function parentCheck(p: Point, all: Point[], evidence: string): ScalarFailure | null {
  const siblings = differingSiblings(p, all)
  if (siblings.length === 0) return null
  const names = [...p.subjects].sort((a, b) => b.length - a.length)
  const withoutNames = (text: string) => names.reduce((acc, n) => (n ? acc.split(n).join(' ') : acc), text)
  const bareEvidence = withoutNames(evidence)
  const mine = p.words
  const theirs = [...new Set(siblings.flatMap(q => q.words))].filter(w => !mine.includes(w))
  const wrong = theirs.find(w => hasWord(bareEvidence, w)) ?? null
  const right = mine.find(w => hasWord(evidence, w)) ?? null
  const field = plainFieldName(p.key, p.parentKey) ?? p.key
  if (mine.length > 0 && !right) return { kind: 'parent', field, words: [...new Set([...mine.slice(0, 1), ...siblings.flatMap(q => q.words.slice(0, 1))])], right: mine[0], wrong }
  if (wrong) return { kind: 'parent', field, words: [], right: mine[0] ?? null, wrong }
  return null
}

function matchScalars(chart: ChartArgs, points: Point[]): ScalarVerdict {
  const labels = chart.labels.map(tidy)
  if (new Set(labels).size !== labels.length) return { ok: false, failure: { kind: 'values' } }
  let valuesMatched = false
  const chosen: Point[][] = []
  const title = tidy(chart.title ?? '')
  for (const dataset of chart.datasets) {
    const series = tidy(dataset.label)
    const candidates = dataset.data.map((value, i) => points.filter(p => {
      if (!sameAtPrecision(value, p.value)) return false
      valuesMatched = true
      return labelFitsPoint(labels[i], series, p)
    }))
    if (candidates.some(c => c.length === 0)) return { ok: false, failure: { kind: valuesMatched ? 'labels' : 'values' } }
    const groups: Array<(p: Point) => boolean> = [
      ...new Set(candidates.flat().map(p => p.key)),
    ].map(key => (p: Point) => p.key === key)
    for (const p of new Set(candidates.flat().map(c => c.parent))) groups.push(c => c.parent === p)
    // Among the figures a label fits, the one whose object the chart's own words name.
    const choose = (c: Point[], g: (p: Point) => boolean, i: number) => {
      const fitting = c.filter(g)
      return fitting.find(p => parentCheck(p, points, `${labels[i]} ${series}`) == null) ?? fitting[0]
    }
    const fit = groups.map(g => candidates.map((c, i) => choose(c, g, i))).find(pick => pick.every(Boolean))
    if (!fit) return { ok: false, failure: { kind: 'labels' } }
    const picked = fit as Point[]
    for (let i = 0; i < picked.length; i++) {
      const failure = parentCheck(picked[i], points, `${labels[i]} ${series}`)
      if (failure) return { ok: false, failure }
    }
    chosen.push(picked)
  }
  // The title is held to the objects the whole chart draws from: "Protein vs target" over figures labelled
  // Eaten and Target is true, and "This month" over last month's figures is not. A word inside a charted
  // figure's own name (a food called "Target brand bar") is the name's.
  const used = chosen.flat()
  const usedWords = new Set(used.flatMap(p => p.words))
  const usedNames = [...new Set(used.flatMap(p => p.subjects))].sort((a, b) => b.length - a.length)
  const bareTitle = usedNames.reduce((acc, n) => (n ? acc.split(n).join(' ') : acc), title)
  for (const p of used) {
    if (p.words.some(w => hasWord(title, w))) continue
    const wrong = [...new Set(differingSiblings(p, points).flatMap(q => q.words))].find(w => !usedWords.has(w) && hasWord(bareTitle, w))
    if (wrong) return { ok: false, failure: { kind: 'parent', field: plainFieldName(p.key, p.parentKey) ?? p.key, words: [], right: p.words[0] ?? null, wrong } }
  }
  return { ok: true, points: chosen }
}

/** A figure's label: the subject it is of, or its field's name, with the object's word beside it ("Eaten",
 *  "Protein eaten"), where a bare word is completed by the series name ("Eaten" in a series "Protein"). */
function labelFitsPoint(label: string, series: string, p: Point): boolean {
  const unit = unitForKey(p.key) ?? p.unit
  const bare = stripUnit(label, unit)
  if (p.subjects.includes(bare)) return true
  if (labelNamesField(bare, p.key, p.parentKey, unit) || labelNamesWeekdayOf(bare, p.key)) return true
  for (const word of p.words) {
    if (!hasWord(bare, word)) continue
    const rest = bare.replace(new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`), ' ').replace(/[()]/g, ' ').trim().replace(/\s+/g, ' ')
    if (rest === '') return labelNamesField(series.replace(new RegExp(`(^|[^a-z0-9])${word}($|[^a-z0-9])`), ' ').trim(), p.key, p.parentKey, unit) ||
      p.subjects.includes(series.trim())
    if (p.subjects.includes(rest) || labelNamesField(rest, p.key, p.parentKey, unit)) return true
  }
  return false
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

/** A title or series name with the plain names of fields that contain a digit taken out of it. */
function withoutFieldNames(text: string): string {
  let out = text
  for (const name of namesWithDigits().sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ')
  }
  return out
}


/**
 * #4412 round 3. A title or a series name that names something else than what is charted.
 *
 * The source line tells the truth, but a title "Overhead press estimated 1RM" over bench rows makes the
 * page contradict itself. So a title or series name that names another SUBJECT (a lift, a food, a band, a
 * day type as "rest day") and does not name what is charted is refused, and the refusal says which. A
 * SERIES NAME that is another FIELD's name ("Steps" over readiness) is refused too.
 *
 * Round 4 narrowed both, because a turn reads several tools and titles are prose:
 *   - Another subject counts only when it comes from the SAME TOOL as the charted rows, or when both are
 *     LIFTS (several tools return lifts: the logged sets, the records, the plateau report, the program's
 *     exercises). A session called "Push" from the program does not contradict a chart of bench rows from
 *     the logged sets ("Push day bench 1RM"), and an injured "shoulder" does not contradict a lift; a title
 *     "Overhead press 1RM" over bench rows does, wherever overhead press was read.
 *   - A title is not held to field names at all: "Sessions", "Where your calories burn" and "Average volume
 *     by weekday" are sentences, and half the field names are ordinary words.
 *   - A series name that is only a unit of what is charted ("kcal", "Calories" over kcal figures), or an
 *     ordinary word that happens to be a field's name ("Score"), names no other field.
 *   - A title that uses a word only the charted subject has ("bench" for Barbell Bench Press) is naming
 *     it. Words every name may hold ("with", "from") do not count.
 *
 * #4495 closed the gap that left: a name that names the charted subject AND puts another beside it ("Chest
 * and back volume", "Chest against back" over chest rows) claims two things and shows one, so it is
 * refused, and the refusal lists every subject put beside it. "Beside" is a joining word or sign between
 * the two names ("and", "vs", "&", "/"), or only punctuation, a metric word or a looser word ("with",
 * "then") when the second name then stands alone ("Chest, back", "Chest with back"). Another subject's
 * word in running prose ("Chest volume is back up", "Chest, the back half of the block", "Chest core
 * lifts") or one the name takes out ("Bench press, not overhead press", "Chest (back and arms excluded)",
 * "Chest volume, back day skipped") is not a claim, as before.
 *
 * What cannot be checked is left alone: a name the results do not contain (a lift never read this turn) is
 * unknown, so a title naming it passes. A name is matched as a whole phrase, longest first, so "incline
 * bench press" is not also "bench press"; a lift written without its equipment ("Bench press" for
 * "Barbell Bench Press") is the same lift. Rows with no subject of their own (a weight, a readiness) have no
 * name for a title to contradict, so a subject is only checked on a chart of rows that have one.
 */
type Charted = { fields: Array<{ key: string; parentKey: string | null }>; subjects: string[]; dayTypes: string[]; exempt: string[]; tools: string[] }
type NameUniverse = {
  fields: Array<{ key: string; parentKey: string | null }>
  /** phrase (lower-case) → the name as the result spells it (and the canonical name the phrase stands for) */
  subjects: Array<{ phrase: string; canon: string; shown: string; tools: Set<string> }>
}

const EQUIPMENT = /^(?:barbell|dumbbell|db|bb|cable|machine|smith|kettlebell|kb|ez[- ]bar|trap[- ]bar)\s+/
const EQUIPMENT_WORD = /(?<![a-z0-9])(barbell|bb|dumbbell|db|cable|machine|smith|kettlebell|kb|(?:ez|trap)(?=[- ]bar))s?(?![a-z0-9])/g
const EQUIPMENT_SHORT: Record<string, string> = { bb: 'barbell', db: 'dumbbell', kb: 'kettlebell' }
const equipmentWords = (text: string) => [...text.matchAll(EQUIPMENT_WORD)].map(m => EQUIPMENT_SHORT[m[1]] ?? m[1])

/** The equipment word of `words` that these lifts' names rule out, or null. A lift whose name says none
 *  ("Leg Press") rules out nothing, and "machine" is said of a cable or a Smith lift too. */
function strayWord(words: string[], lifts: string[]): string | null {
  const stated = lifts.map(equipmentWords)
  if (lifts.length === 0 || stated.some(own => own.length === 0)) return null
  const own = new Set(stated.flat())
  if (own.has('cable') || own.has('smith')) own.add('machine')
  return words.find(w => !own.has(w)) ?? null
}

/**
 * #5063. An equipment word a title or a series name says that the lift it names does not have ("Dumbbell
 * bench press" over the barbell's rows), or null. A name with no equipment word says nothing wrong.
 * `holds` is the one lift a series is known to hold.
 */
function wrongEquipment(text: string, named: Mention[], lifts: string[], holds: string | null): string | null {
  const stray = strayWord(equipmentWords(text), holds ? [holds] : lifts)
  if (stray || holds) return stray
  // A title may name several lifts, so each name is also held to the word before it.
  for (const m of named) {
    const before = text.slice(0, m.start).trimEnd().split(/[\s-]+/).pop() ?? ''
    const own = lifts.filter(l => l.replace(EQUIPMENT, '') === m.canon.replace(EQUIPMENT, ''))
    const word = strayWord(equipmentWords(before), own)
    if (word) return word
  }
  return null
}

/** Words that are a field's name and also ordinary words: a title holding one is not naming that field. */
const GENERIC_FIELD_WORDS = new Set(['score', 'net', 'left', 'position', 'factor', 'min', 'max', 'n', 'count', 'deficit', 'budget', 'duration', 'efficiency'])
const subjectOK = (n: string) => n.length >= 4 && /[a-z]/.test(n)

/** Words a food's or a lift's name may hold that say nothing about which one it is. */
const NAME_FILLER = new Set(['with', 'from', 'your', 'each', 'that', 'this', 'over', 'plain', 'plus', 'into', 'style', 'some', 'more', 'less', 'than', 'half', 'only', 'homemade'])

/**
 * Every lift a result of this turn names, whichever tool returned it: the `exercise` or `exerciseName` of
 * a row, the `name` of a row of an `exercises` list (the program), the keys of a `records` map.
 */
function liftNamesIn(node: unknown, key: string | null, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const el of node) {
      if (key === 'exercises' && isPlainObject(el) && typeof el.name === 'string' && el.name.trim() !== '') out.add(tidy(el.name))
      liftNamesIn(el, key, out)
    }
    return
  }
  if (!isPlainObject(node)) return
  for (const k of ['exercise', 'exerciseName']) {
    const v = node[k]
    if (typeof v === 'string' && v.trim() !== '') out.add(tidy(v))
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === 'records' && isPlainObject(v)) for (const name of Object.keys(v)) out.add(tidy(name))
    liftNamesIn(v, k, out)
  }
}

function liftNamesReadThisTurn(messages: ModelMessage[]): Set<string> {
  const out = new Set<string>()
  for (const r of readResultsThisTurn(messages)) liftNamesIn(r.value, null, out)
  return out
}

function nameUniverse(sets: RowSet[], points: Point[]): NameUniverse {
  const fields = new Map<string, { key: string; parentKey: string | null }>()
  const subjects = new Map<string, { phrase: string; canon: string; shown: string; tools: Set<string> }>()
  const put = (phrase: string, canon: string, shown: string, tool: string) => {
    const have = subjects.get(phrase)
    if (have) have.tools.add(tool)
    else subjects.set(phrase, { phrase, canon, shown, tools: new Set([tool]) })
  }
  const addField = (key: string, parentKey: string | null) => { fields.set(`${parentKey ?? ''}.${key}`, { key, parentKey }) }
  const addSubject = (tool: string, shown: string | null, dayType = false) => {
    if (!shown) return
    const canon = tidy(shown)
    if (dayType) {
      put(`${canon} day`, `day:${canon}`, `${shown} day`, tool)
      return
    }
    if (!subjectOK(canon)) return
    put(canon, canon, shown, tool)
    const bare = canon.replace(EQUIPMENT, '')
    if (bare !== canon && subjectOK(bare) && (!subjects.has(bare) || subjects.get(bare)?.canon === canon)) put(bare, canon, shown, tool)
  }
  for (const set of sets) {
    for (const f of numericFields(set)) addField(f, set.key)
    if (set.owner && set.ownerKey && set.ownerKey !== 'name') addSubject(set.tool, set.owner, set.ownerKey === 'dayType')
    for (const r of set.rows) {
      if (r.name && r.nameKey !== 'key') addSubject(set.tool, r.name, r.nameKey === 'dayType')
      else if (r.name && r.nameKey === 'key' && !/^(?:current|past|morning|evening|totals|targets)$/.test(tidy(r.name))) addSubject(set.tool, r.name)
      if (r.subject) addSubject(set.tool, r.subject)
    }
  }
  for (const p of points) {
    addField(p.key, p.parentKey)
    for (const sub of p.subjects) if (sub !== p.dayType) addSubject(p.tool, sub)
  }
  return { fields: [...fields.values()], subjects: [...subjects.values()] }
}

type Mention = { canon: string; shown: string; start: number; end: number }

const wholeWord = (w: string) => new RegExp(`(?<![a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'g')

/**
 * Where a text names each subject, longest phrase first, each phrase used up so a shorter one inside it is
 * not also named ("back" inside "lower back"). A plural names the same subject ("chests", "lunges").
 * `text` is already tidied; positions are offsets into it.
 */
function subjectMentions(text: string, comparable: NameUniverse['subjects']): Mention[] {
  let rest = text
  const out: Mention[] = []
  for (const s of [...comparable].sort((a, b) => b.phrase.length - a.phrase.length)) {
    for (const form of [`${s.phrase}es`, `${s.phrase}s`, s.phrase]) {
      for (const m of rest.matchAll(wholeWord(form))) out.push({ canon: s.canon, shown: s.shown, start: m.index, end: m.index + form.length })
      rest = rest.replace(wholeWord(form), x => ' '.repeat(x.length))
    }
  }
  return out
}

/** Words beside a name that say nothing about which subject it is: "Chest volume vs back volume" is "Chest vs back". */
const METRIC_FILLER = new Set(['total', 'volume', 'sets', 'reps', 'weight', 'load', 'tonnage', 'strength', 'training', 'work', 'weekly', 'daily', 'monthly', 'average', 'avg', 'estimated', 'est', '1rm', 'e1rm', 'max', 'kg', 'lb', 'lbs', 'ratio'])
const DETERMINER = new Set(['the', 'a', 'an', 'my', 'your'])
/** Words that put two names side by side as two things shown. */
const JOINER = /^(?:and|or|and or|vs|v|versus|against|plus|plus (?:bit of|little|little bit of|some)|and separately|alongside|compared (?:to|with)|next to|as well as|and also)$/
/** Words that do so only when the second name stands alone: "Chest with back", not "Chest volume with back pain". */
const LOOSE_JOINER = /^(?:with|then|and then|followed by|to|x|more than|less than|relative to)$/
/**
 * Words of order or measure. Between two names they join only when the second name is bare: nothing after
 * it, not even a metric word. "Chest after back" names two muscles; "Chest volume after back sets" and
 * "Chest volume after core work" say when the chest volume was measured (#4507).
 */
const BARE_JOINER = /^(?:by|before|after|over)$/
const JOINER_AHEAD = /^(?:and|or|vs|v|versus|against|plus|alongside|compared|next to|as well as)(?![a-z0-9])/
const JOINER_BEHIND = /(?<![a-z0-9])(?:and|or|vs|v|versus|against|plus|alongside|with|to|than)$/
/** What follows a name and takes it back out: "Chest and back (back excluded)", "Chest, back day skipped". */
const TAKEN_OUT = /^(?:[\s,(]*(?:days?|work|training|volume|sets|sessions?)\b)*[\s,(]*(?:excluded|omitted|removed|skipped|moved|dropped|swapped|missed|off|not (?:included|counted|shown)|left out|ruled out|set aside)\b/
/**
 * Between two names of one taken-out list: a bare comma, or a joining word or sign (", and", " or", " vs", " & ", "/"),
 * with metric words before the joiner ("back volume and arms volume excluded"). Not a semicolon, a full stop,
 * a comma that follows a metric word, or any other word: those end the list.
 */
const LIST_GAP = new RegExp(`^(?:\\s*,\\s*|(?:\\s+(?:${[...METRIC_FILLER].join('|')}))*(?:\\s*,)?\\s*(?:\\s(?:and|or|vs|versus|v)\\s+|[&+/]\\s*))$`)
const HYPHEN_COMPOUND = /^-(?:off|to-back)(?![a-z0-9])/
const GAP_WORD = /[a-z0-9]+(?:'[a-z0-9]+)*/g
/** How far from a name the words around it are read. A title is a line, not a page. */
const NEAR = 80

/**
 * How two names stand to each other given the text between them: 'strong' when a joining word or sign
 * puts them side by side ("and", "vs", "&", "/"); 'weak' when only punctuation or a metric word does
 * ("Chest, back", "Chest - back volume") or a looser word ("Chest with back"), which counts only if the
 * second name stands alone; null when other words come between ("Chest volume is back up", "Bench press,
 * not overhead press", "Chest (excl. back)", "Chest volume, the back half of the block").
 */
function joinBetween(gap: string, filler: Set<string>): 'strong' | 'weak' | 'bare' | null {
  if (gap.length > NEAR) return null
  const words = (gap.match(GAP_WORD) ?? []).filter(w => !METRIC_FILLER.has(w) && !filler.has(w))
  const said = words.filter(w => !DETERMINER.has(w))
  if (said.length === 0) {
    if (/[&+/]/.test(gap)) return 'strong'
    // "Chest, the back half": a determiner after bare punctuation starts a phrase, not a second item.
    return words.length === 0 ? 'weak' : null
  }
  const phrase = said.join(' ')
  return JOINER.test(phrase) ? 'strong' : LOOSE_JOINER.test(phrase) ? 'weak' : BARE_JOINER.test(phrase) ? 'bare' : null
}

/**
 * Does a name stand alone on the side away from the name it is weakly joined to: nothing there, a sign, a
 * joining word or the next name, with only metric words between? "Chest, back" and "Chest - back volume"
 * do; "Chest: back on track", "Chest core lifts" and "Coming back, chest volume" do not.
 */
function standsAlone(text: string, b: { start: number; end: number }, side: 'after' | 'before', neighbour: { start: number; end: number } | undefined, filler: Set<string>, bare = false): boolean {
  // `bare`: not even a metric word or a joining word may sit beside the name ("after arms and shoulders day").
  const isFiller = (w: string) => !bare && (METRIC_FILLER.has(w) || filler.has(w))
  if (side === 'after') {
    let at = b.end
    for (;;) {
      const m = text.slice(at, at + NEAR).match(/^\s*([a-z0-9]+(?:'[a-z0-9]+)*)/)
      if (!m || !isFiller(m[1])) break
      at += m[0].length
    }
    const raw = text.slice(at, at + NEAR)
    const rest = raw.trimStart()
    const here = at + (raw.length - rest.length)
    // A hyphen set off by spaces separates ("Chest - back - quads"); one attached to the name is part of
    // a word ("back-to-back", "back-off").
    const dash = raw !== rest && /^-(?:\s|$)/.test(rest)
    return rest === '' || /^[^a-z0-9'-]/.test(rest) || dash || (!bare && JOINER_AHEAD.test(rest)) || neighbour?.start === here
  }
  let at = b.start
  for (;;) {
    const m = text.slice(Math.max(0, at - NEAR), at).match(/([a-z0-9]+(?:'[a-z0-9]+)*)\s*$/)
    if (!m || !isFiller(m[1])) break
    at -= m[0].length
  }
  const raw = text.slice(Math.max(0, at - NEAR), at)
  const rest = raw.trimEnd()
  const here = Math.max(0, at - NEAR) + rest.length
  const dash = raw !== rest && /(?:^|\s)-$/.test(rest)
  return rest === '' || /[^a-z0-9'-]$/.test(rest) || dash || (!bare && JOINER_BEHIND.test(rest)) || neighbour?.end === here
}

/**
 * The subjects a text claims to show beside the charted one: each is joined to a charted name, or to one
 * already claimed ("Chest, back and quads"), and is not taken back out ("Chest (back and arms excluded)").
 */
function claimedBeside(text: string, anchors: Array<{ start: number; end: number }>, others: Mention[], filler: Set<string>): Mention[] {
  // Only neighbours can be joined: a name between two others is itself a word between them. So one pass
  // each way, repeated until nothing changes, follows every chain in time linear in the names.
  const items = [...anchors.map(a => ({ ...a, other: null as Mention | null, held: true, out: false, listed: false })), ...others.map(o => ({ start: o.start, end: o.end, other: o as Mention | null, held: false, out: false, listed: false }))]
    .sort((x, y) => x.start - y.start)
  // One list needs a bare comma, "and" / "or" or a sign between its names, with at most a metric word after
  // a name that is followed by "and"/"or" ("back volume and arms volume excluded"). A semicolon, a full
  // stop or a comma after a metric word ends the list: "Chest, back; quads excluded" takes out only quads.
  const inList = (between: string) => LIST_GAP.test(between)
  // The words that take a name out ("excluded") are not between it and the next name.
  const gapStart = (i: number) => items[i].end + (items[i].out ? (text.slice(items[i].end, items[i].end + NEAR).match(TAKEN_OUT)?.[0].length ?? 0) : 0)
  const gap = (i: number) => joinBetween(text.slice(Math.min(gapStart(i), items[i + 1].start), items[i + 1].start), filler)
  // Taken out by what follows it, or one of a list that is: "back and arms excluded" takes out both.
  for (let i = items.length - 1; i >= 0; i--) {
    const x = items[i]
    if (!x.other) continue
    x.out = TAKEN_OUT.test(text.slice(x.end, x.end + NEAR))
    const next = items[i + 1]
    x.listed = x.out || (next?.other != null && next.listed && next.start >= x.end && inList(text.slice(x.end, Math.max(x.end, next.start))))
  }
  const claims = (i: number, from: number): boolean => {
    const b = items[i], a = items[from]
    if (!a || !a.held || b.held || !b.other) return false
    if (a.end > b.start && b.end > a.start) return false
    // "back-off" and "back-to-back" are one word each, not the back. Only for the back: "quads-off" is not a word.
    if (b.other.canon === 'back' && (HYPHEN_COMPOUND.test(text.slice(b.end, b.end + 8)) || /(?<![a-z0-9])to-$/.test(text.slice(Math.max(0, b.start - 3), b.start)))) return false
    const before = a.end <= b.start
    const how = before ? gap(from) : gap(i)
    // A name that is taken out is not claimed, but it does not end the chain: "Chest, quads excluded, back"
    // still puts back beside chest.
    if (b.out) return how !== null
    if (how === 'strong') return true
    if (how === null || b.listed) return false
    const bare = how === 'bare'
    return before ? standsAlone(text, b, 'after', items[i + 1], filler, bare) : standsAlone(text, b, 'before', items[i - 1], filler, bare)
  }
  for (let grew = true; grew;) {
    grew = false
    for (let i = 1; i < items.length; i++) if (claims(i, i - 1)) { items[i].held = true; grew = true }
    for (let i = items.length - 2; i >= 0; i--) if (claims(i, i + 1)) { items[i].held = true; grew = true }
  }
  return items.filter(x => x.held && !x.out && x.other).map(x => x.other as Mention)
}

/** The period a piece of text says its figures are of: "weekly", "per day", "by month". */
const PERIOD_PHRASES: Record<'day' | 'week' | 'month', RegExp> = {
  day: /\b(?:daily|per day|each day|every day|by day|day by day)\b/,
  week: /\b(?:weekly|per week|each week|every week|by week|week by week|week on week)\b/,
  month: /\b(?:monthly|per month|each month|every month|by month|month by month)\b/,
}

/** A period word that qualifies a goal or a target: "weekly goal", "the monthly target", "goal per week". */
const GOAL_PERIOD = /\b(?:(?:daily|weekly|monthly)\s+(?:goals?|targets?)|(?:goals?|targets?)\s+(?:per|each|every|by)\s+(?:day|week|month))\b/g

/** A field that is a mean of daily readings (`avgWeightKg`): its week or month row is still a per-day figure. */
const isDailyMean = (key: string) => /^avg[A-Z]/.test(key)

/**
 * A title or series name that says daily, weekly or monthly over a trend series of another bucket.
 * `means[i]` says series `i` is a mean of daily readings: "average daily weight" and "protein per
 * day" are true of its week and month rows, so a day word is no fault there. A total's is.
 */
function periodFault(chart: ChartArgs, bucket: string, means: boolean[]): string | null {
  if (!Object.hasOwn(PERIOD_PHRASES, bucket)) return null
  const texts: Array<{ where: string; text: string; mean: boolean }> = [
    ...(chart.title ? [{ where: 'title', text: chart.title, mean: means.length > 0 && means.every(Boolean) }] : []),
    ...chart.datasets.map((d, i) => ({ where: 'series name', text: d.label, mean: means[i] === true })),
  ]
  for (const { where, text, mean } of texts) {
    // "Day-by-day" and "per-week" say the same as their spaced forms.
    // A period word on a goal or a target ("weekly goal", "goal per week") is about the goal, not the rows.
    const plain = tidy(text).replace(/-/g, ' ').replace(GOAL_PERIOD, ' ')
    const said = (Object.keys(PERIOD_PHRASES) as Array<keyof typeof PERIOD_PHRASES>)
      .filter(p => PERIOD_PHRASES[p].test(plain))
      .filter(p => !(mean && p === 'day'))
    if (said.length > 0 && !said.includes(bucket as keyof typeof PERIOD_PHRASES)) {
      return `The ${where} "${text}" says ${BUCKET_WORDS[said[0]]}, but these rows are ${BUCKET_WORDS[bucket]} (one per ${bucket}). Say ${BUCKET_WORDS[bucket]} or leave the period out.`
    }
  }
  return null
}

function namesFault(chart: ChartArgs, charted: Charted, universe: NameUniverse, lifts: Set<string>): string | null {
  const chartedNames = new Set(charted.fields.flatMap(f => [...fieldNames(f.key, f.parentKey).map(tidy), tidy(f.key)]))
  // Several lifts in one chart (#5063): each may be said without its equipment, though the read's own search
  // term ("bench press") is a name in the result too.
  const bare = charted.subjects.length > 1 ? charted.subjects.map(sub => sub.replace(EQUIPMENT, '')) : []
  const chartedSubjects = new Set([...charted.subjects, ...bare, ...charted.dayTypes.map(t => `day:${t}`)])
  const chartedUnits = new Set(charted.fields.flatMap(f => unitSpellings(unitForKey(f.key))))
  const chartedParentWords = new Set(charted.fields.flatMap(f => (f.parentKey ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)))
  // What the charted subject can be compared with: subjects of the same tool, and, for a chart of a lift,
  // every lift read this turn.
  const chartsALift = charted.subjects.some(sub => lifts.has(sub))
  const comparable = universe.subjects.filter(s => charted.tools.some(tool => s.tools.has(tool)) || (chartsALift && lifts.has(s.canon)))
  const otherWords = new Set(comparable.filter(s => !chartedSubjects.has(s.canon)).flatMap(s => s.phrase.split(' ')))
  const chartedWords = [...new Set(charted.fields.map(f => plainFieldName(f.key, f.parentKey)).filter((n): n is string => n != null))]
  const chartedAbout = [...new Set([...charted.subjects, ...charted.dayTypes.map(t => `the ${t} day`)])]
  const fillerWords = new Set(chartedWords.flatMap(w => tidy(w).split(' ')))
  const list = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)
  const describe = [...chartedAbout, ...chartedWords].slice(0, 4).join(', ') || 'what the tools returned'
  const texts: Array<{ where: string; text: string; series: boolean; at: number }> = [
    ...(chart.title ? [{ where: 'title', text: chart.title, series: false, at: -1 }] : []),
    ...chart.datasets.map((d, at) => ({ where: 'series name', text: d.label, series: true, at })),
  ]
  const held = chart.datasets.length > 1 ? seriesSubjects(chart, charted.subjects) : charted.subjects.length === 1 ? charted.subjects : null
  for (const { where, text, series, at } of texts) {
    // A word the chart is allowed to use for the object a figure sits under ("Eaten", "Target") is not a field's name.
    const t = charted.exempt.reduce((acc, w) => (hasWord(acc, w) ? acc.split(w).join(' ') : acc), tidy(text)).trim()
    if (t === '') continue
    const mentions = subjectMentions(t, comparable)
    // Rows with no subject of their own (a weight, a readiness) have no name for a title to contradict; a
    // chart tied to no day type (a plan with one kind of day) has no day type for one to contradict.
    const checkable = (n: { canon: string }) => (n.canon.startsWith('day:') ? charted.dayTypes.length > 0 : charted.subjects.length > 0)
    const others = mentions.filter(n => checkable(n) && !chartedSubjects.has(n.canon))
    // A word of the charted subject's own name that no other subject shares is naming it: "bench" for
    // Barbell Bench Press, but not "press" when Overhead Press was read too.
    const ownWords = [...new Set(charted.subjects.flatMap(sub => sub.split(' ')).filter(w => w.length >= 4 && !NAME_FILLER.has(w) && !otherWords.has(w)))]
    const whole = mentions.filter(n => chartedSubjects.has(n.canon))
    const own = held?.[at]
    const equipment = wrongEquipment(t, whole, charted.subjects.filter(sub => lifts.has(sub)), own && lifts.has(own) ? own : null)
    if (equipment) {
      return `The ${where} "${text}" says ${equipment}, but these values are ${list(charted.subjects)}. Name each lift with its own equipment, or with none.`
    }
    // Whole mentions never overlap (each phrase is used up as it is read), so sorted by start the one that
    // could hold a word is the last one starting at or before it: a binary search, not a scan of every one.
    const wholeSorted = [...whole].sort((x, y) => x.start - y.start)
    const insideWhole = (w: { start: number; end: number }) => {
      let lo = 0, hi = wholeSorted.length - 1, at = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (wholeSorted[mid].start <= w.start) { at = mid; lo = mid + 1 } else hi = mid - 1
      }
      return at >= 0 && w.end <= wholeSorted[at].end
    }
    const anchors = [
      ...whole,
      ...ownWords.flatMap(w => [...t.matchAll(wholeWord(w))].map(m => ({ start: m.index, end: m.index + w.length })))
        .filter(w => !insideWhole(w)),
    ]
    // A name that names nothing charted and names another subject is that subject's name. One that names
    // the charted subject too is refused only for a subject it puts beside it: "Chest and back volume" and
    // "Chest against back" over chest rows claim two things and show one (#4495), while "Chest volume is
    // back up" and "Bench press, not overhead press" claim one.
    const wrong = anchors.length === 0 ? [...others].sort((x, y) => x.start - y.start) : claimedBeside(t, anchors, others, fillerWords)
    if (wrong.length > 0) {
      const shown = [...new Map(wrong.map(n => [n.canon, n.shown])).values()]
      return `The ${where} "${text}" names ${list(shown)}, but these values are ${describe}. Name what is charted, or leave it out.`
    }
    // A title is prose and is not held to field names; a series name is.
    if (!series) continue
    // Only a unit of what is charted ("kcal", "Calories"), or an ordinary word that is also a field's name.
    if (GENERIC_FIELD_WORDS.has(t) || chartedUnits.has(t)) continue
    // Or the words of the object the figures sit under: "Volume" for the figures of `avgVolumeByWeekday`.
    if (t.split(' ').every(w => chartedParentWords.has(w))) continue
    const namesField = (f: { key: string; parentKey: string | null }) => labelNamesField(t, f.key, f.parentKey, null)
    if (charted.fields.some(f => namesField(f))) continue
    const otherField = universe.fields.find(f => !fieldNames(f.key, f.parentKey).some(n => chartedNames.has(tidy(n))) && namesField(f))
    if (otherField) {
      return `The ${where} "${text}" names ${plainFieldName(otherField.key, otherField.parentKey) ?? otherField.key}, but these values are ${describe}. Name what is charted, or leave it out.`
    }
  }
  return null
}


export type ChartVerdict =
  | { ok: true; output: ChartOutput }
  | { ok: false; message: string }

const SHOWN_LIMIT = 8

/** The numbers the read tools returned in turns before the last user message. */
function numbersReadEarlier(messages: ModelMessage[]): Leaf[] {
  let to = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') { to = i; break }
  }
  const out: Leaf[] = []
  for (const r of readResultsIn(messages.slice(0, to))) collectLeaves(r.value, r.tool, null, null, out)
  return out
}

/** Is there a stubbed read (#4449) before the last user message? */
function earlierReadsOmitted(messages: ModelMessage[]): boolean {
  let to = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') { to = i; break }
  }
  return messages.slice(0, to).some(m => m.role === 'tool' && Array.isArray(m.content) &&
    m.content.some(part => part.type === 'tool-result' && !NOT_A_SOURCE.has(part.toolName) &&
      isOmittedRead((part.output as { value?: unknown } | undefined)?.value)))
}

/** Runs the check. `ok: false` carries the plain-words refusal the model reads. */
export function checkChart(chart: ChartArgs, messages: ModelMessage[]): ChartVerdict {
  // The tool's schema caps a title at 60 and a series name at 40, but the checker is safe whoever calls
  // it: a name past CHART_CHECK_NAME_MAX is refused before any matching reads it, so the cost of a check
  // never depends on how long the model wrote.
  if (chart.title !== undefined && chart.title.length > CHART_CHECK_NAME_MAX) {
    return { ok: false, message: `The chart title is ${chart.title.length} characters long; a title is one short line. Shorten it to a few words and call again.` }
  }
  const long = chart.datasets.find(d => d.label.length > CHART_CHECK_NAME_MAX)
  if (long) {
    return { ok: false, message: `The series name starting "${Array.from(long.label).slice(0, 20).join('')}" is ${long.label.length} characters long; a series name is a few words. Shorten it and call again.` }
  }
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
  const missingValues: number[] = []
  for (const dataset of chart.datasets) {
    for (const value of dataset.data) {
      if (!leaves.some(l => sameAtPrecision(value, l.value)) && !missing.includes(String(value))) { missing.push(String(value)); missingValues.push(value) }
    }
  }

  // The title and the series names are model text under the same "checked" mark: a standalone number in
  // one is a claim. It passes when it is a result number, written in the labels, the number of labels
  // or the length of a series ("Last 7 days", "Top 3 lifts"); a series name may also number its series
  // ("Set 1"), which counts a position, not a measurement. A number that is part of a field's own plain
  // name ("Average drop at 60 s") is not a claim either.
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
    for (const n of standaloneNumbersIn(withoutFieldNames(text))) {
      if (!claim(n, place) && !missing.includes(n.text)) missing.push(n.text)
    }
  }

  if (missing.length > 0) {
    const shown = missing.slice(0, SHOWN_LIMIT).join(', ') + (missing.length > SHOWN_LIMIT ? `, and ${missing.length - SHOWN_LIMIT} more` : '')
    // A value that is in the conversation, but in a read from before the question that started this reply.
    const earlier = numbersReadEarlier(messages)
    // #4449: an earlier turn's read is sent as a stub, with no numbers in it, so the match above can no
    // longer say "it was in an earlier read". When a stub is there the refusal says what is true: the read
    // is no longer shown, and the way out is the same.
    if (missingValues.length === missing.length && earlierReadsOmitted(messages)) {
      return {
        ok: false,
        message: `These values (${shown}) are not in a read from this turn; reads from earlier turns are no longer shown to you. Read the tool again this turn, then chart what it returns, exactly as returned, never a sum, average or percentage you worked out; or answer in words.`,
      }
    }
    if (missingValues.length === missing.length && missingValues.every(v => earlier.some(l => sameAtPrecision(v, l.value)))) {
      return {
        ok: false,
        message: `These values (${shown}) were only in a read from an earlier turn. Read the tool again this turn, then chart what it returns, or answer in words.`,
      }
    }
    return {
      ok: false,
      message:
        `These values are not in any result you read: ${shown}. Chart only numbers a read tool returned this turn, exactly as returned; ` +
        'never a sum, average or percentage you worked out. Read the tool first, or answer in words.',
    }
  }

  // #4412. Present is not enough: the series must be one field of one result, under that result's labels.
  const sets = rowSetsReadThisTurn(messages)
  const allPoints = pointsReadThisTurn(messages)
  const verdict = matchSeries(chart, sets)
  if (!verdict.ok) {
    // A bar or pie of a handful of single figures (a lift's 1RM across lifts, one day's macros) is not a series.
    const points = chart.chartType === 'line' ? [] : allPoints
    const scalars = chart.chartType === 'line' ? null : matchScalars(chart, points)
    if (scalars?.ok) {
      const fault = namesFault(chart, chartedFigures(scalars.points.flat(), points), nameUniverse(sets, allPoints), liftNamesReadThisTurn(messages))
      return fault ? { ok: false, message: fault } : scalarOutput(scalars.points, points)
    }
    if (scalars && !scalars.ok && scalars.failure.kind === 'parent') return { ok: false, message: parentRefusal(scalars.failure) }
    const seriesValuesMatched = verdict.failure.kind !== 'values'
    if (!seriesValuesMatched && scalars && !scalars.ok && scalars.failure.kind === 'labels') return { ok: false, message: FIGURE_LABELS }
    return { ok: false, message: seriesRefusal(verdict.failure) }
  }

  const { match } = verdict
  const set = match.set
  const charted: Charted = {
    fields: match.classes.flat().map(key => ({ key, parentKey: set.key })),
    subjects: match.by === 'name'
      ? match.rows.filter(r => r.name && r.nameKey !== 'dayType').map(r => tidy(r.name as string))
      : [...new Set(match.rows.map(r => r.subject).filter((n): n is string => !!n).map(tidy))],
    dayTypes: [...new Set([
      ...(set.ownerKey === 'dayType' && set.owner ? [tidy(set.owner)] : []),
      ...(match.by === 'name' ? match.rows.filter(r => r.nameKey === 'dayType' && r.name).map(r => tidy(r.name as string)) : []),
    ])],
    exempt: [],
    tools: [set.tool],
  }
  const fault = namesFault(chart, charted, nameUniverse(sets, allPoints), liftNamesReadThisTurn(messages))
  if (fault) return { ok: false, message: fault }
  const wrongPeriod = set.tool === 'getTrendSeries' && set.bucket
    ? periodFault(chart, set.bucket, match.classes.map(cls => cls.length > 0 && cls.every(isDailyMean)))
    : null
  if (wrongPeriod) return { ok: false, message: wrongPeriod }
  const names = [...new Set(match.fields.map(f => plainFieldName(f, set.key)).filter((n): n is string => n != null))]
  // Whose rows these are: a lift, a food's day, or the day type or band they sit under ("training day").
  const ownerText = set.owner ? (set.ownerKey === 'dayType' ? dayTypeWords(set.owner)[0] ?? null : set.owner) : null
  const subject = match.by === 'name'
    ? (set.ownerKey === 'dayType' || set.ownerKey === 'label' ? ownerText : null)
    : [...new Set(match.rows.map(r => r.subject).filter((n): n is string => !!n))].join(' and ') || ownerText
  const label = [subject, names.join(' and ') || null].filter(Boolean).join(' ')
  const range = rangeOf(match, sets)
  // One unit only when every series reads in it; mixed or unnamed sources show none.
  const units = match.fields.map(f => new Set([unitForKey(f) ?? match.rows[0]?.unit].filter((u): u is string => !!u)))
  const common = [...units[0]].filter(u => units.every(s => s.has(u)))
  const unit = common.length === 1 ? common[0] : undefined
  const detail = [label || null, range].filter(Boolean).join(', ')
  return {
    ok: true,
    output: {
      status: 'shown', checked: true,
      source: `From ${sourceWords(set)}${detail ? `: ${detail}` : ''}`,
      ...(unit ? { unit } : {}),
    },
  }
}

/** What a figure chart charts, for the title and series names to be held to. */
function chartedFigures(used: Point[], all: Point[]): Charted {
  return {
    fields: used.map(p => ({ key: p.key, parentKey: p.parentKey })),
    subjects: [...new Set(used.flatMap(p => p.subjects.filter(sub => sub !== p.dayType)))],
    dayTypes: [...new Set(used.map(p => p.dayType).filter((d): d is string => !!d))],
    exempt: [...new Set(all.flatMap(p => p.words))],
    tools: [...new Set(used.map(p => p.tool))],
  }
}

function scalarOutput(chosen: Point[][], all: Point[]): ChartVerdict {
  const used = chosen.flat()
  const phrases = [...new Set([...new Set(used.map(p => p.tool))].map(t => SOURCE_WORDS[t] ?? 'your data'))]
  const names = [...new Set(used.map(p => plainFieldName(p.key, p.parentKey)).filter((n): n is string => n != null))]
  // The word of the object a figure is from, printed when the same field is under another object too.
  const shared = (p: Point) => differingSiblings(p, all).length > 0
  const words = [...new Set(used.filter(p => shared(p) && p.words.length > 0).map(p => p.words[0]))]
  const units = chosen.map(set => new Set(set.map(p => unitForKey(p.key) ?? p.unit)))
  const first = [...units[0]]
  const unit = units.every(u => u.size === 1) && first.length === 1 && first[0] && units.every(u => u.has(first[0]!)) ? first[0]! : undefined
  const named = names.join(' and ') + (words.length > 0 ? ` (${words.join(' and ')})` : '')
  return {
    ok: true,
    output: {
      status: 'shown', checked: true,
      source: `From ${phrases.length > 3 ? 'your data' : phrases.join(' and ')}${named ? `: ${named}` : ''}`,
      ...(unit ? { unit } : {}),
    },
  }
}

/** The dates, or months, of the matched rows, from the rows themselves and never from the labels. */
function rangeOf(match: Candidate, sets: RowSet[]): string | null {
  const rows = match.rows
  if (match.by === 'name') return null
  if (match.by === 'period') {
    const periods = rows.map(r => r.period).filter((p): p is { y: number; m: number } => p != null).map(p => `${p.y}-${String(p.m).padStart(2, '0')}`).sort()
    if (periods.length === 0) return null
    return periods[0] === periods[periods.length - 1] ? monthYear(periods[0]) : `${monthYear(periods[0])} to ${monthYear(periods[periods.length - 1])}`
  }
  const dates = rows.map(r => r.date).filter((d): d is string => d != null).sort()
  if (dates.length === 0) return null
  const [first, last] = [dates[0], dates[dates.length - 1]]
  // A range that crosses a new year, or is a year or more long, says which years.
  const days = (Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000
  // So does a range inside one year when the same result holds the same days of another year.
  const sameDays = (d: string) => d.slice(5) >= first.slice(5) && d.slice(5) <= last.slice(5)
  const years = first.slice(0, 4) !== last.slice(0, 4) || days >= 365 ||
    sets.some(s => s.result === match.set.result && s.rows.some(r => r.date != null && r.date.slice(0, 4) !== first.slice(0, 4) && sameDays(r.date)))
  const show = (d: string) => `${formatDateDisplay(d)}${years ? ` ${d.slice(0, 4)}` : ''}`
  return first === last ? formatDateDisplay(first) : `${show(first)} to ${show(last)}`
}

const FIGURE_LABELS =
  'Name each figure by its field or its subject: the field\'s plain name (for example "Protein", "Estimated 1RM", with its unit if you like) ' +
  'or the lift or item it belongs to, one different label each. Or answer in words.'

/** The chart ends the reply, so a smaller one has to say so itself, before the call. */
const SAY_WHAT_IS_MISSING = 'If you chart less than was asked, say in your sentence what is missing.'

function seriesRefusal(f: SeriesFailure): string {
  switch (f.kind) {
    case 'gaps':
      return `These two series have different empty days: chart the days where both have a value, or one at a time. ${SAY_WHAT_IS_MISSING}`
    case 'ambiguous':
      return f.owners
        ? `These values are the same under more than one day type (${f.owners.slice(0, 4).join(', ')}). Say which one in the title or a series name (for example "${capitalize(f.owners[0])} day").`
        : 'These labels fit more than one stretch of the rows. Label every point with its date (for example 2026-12-01 or 1 Dec), so only one stretch fits.'
    case 'apart':
      return `These series are for different ${f.muscles ? 'muscles' : f.names.length > 2 ? 'subjects' : 'exercises'} (${f.names.slice(0, 4).join(', ')}), each on its own rows. ` +
        `They share a chart only as the same field, under dates every one of them has, each series named for its own ${f.muscles ? 'muscle' : 'lift'}. ` +
        `Otherwise chart one at a time, with its own dates. ${SAY_WHAT_IS_MISSING}`
    case 'too-many':
      return `Each of these series could be one of too many fields of one result to tell which is which. Chart one or two series at a time. ${SAY_WHAT_IS_MISSING}`
    case 'subjects':
      return `These rows are for more than one ${f.muscles ? 'muscle' : f.names.length > 2 ? 'subject' : 'exercise'} (${f.names.slice(0, 4).join(', ')}). Chart the rows of one of them, with none skipped, and label with its dates, or one series for each, named for it. ${SAY_WHAT_IS_MISSING}`
    case 'series-name':
      return `The series "${f.series}" holds ${f.other === f.series ? 'another field' : 'values of another field than ' + f.other}. Name each series for the field its values are from.`
    case 'labels':
      return `The labels do not match the rows these values come from. Label each value with its row's own date, in the same order as the values: ${ACCEPTED_DATE_FORMS}. Or with the row's own name where rows have names. ${SAY_WHAT_IS_MISSING}`
    default:
      return 'These values are not one field of one tool result, in the order the tool returned them. Chart one field (for example every `weightKg`) across consecutive rows, ' +
        `skipping none that has a value, or a few single figures; never mix fields or work anything out. Or answer in words. ${SAY_WHAT_IS_MISSING}`
  }
}

function parentRefusal(f: Extract<ScalarFailure, { kind: 'parent' }>): string {
  const right = f.right ? ` These values are the ${f.right} figures.` : ''
  if (f.wrong) return `"${f.wrong}" is the wrong word for these ${f.field} values.${right} Say which each value is from in its label or series name, with the right word.`
  return `${capitalize(f.field)} is in more than one part of the result (${f.words.join(' and ')}). Say which each value is from in its label or series name.${right}`
}
