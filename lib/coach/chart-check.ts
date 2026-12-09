import type { ModelMessage } from 'ai'
import type { ChartArgs, ChartOutput } from '@trainingai/shared/coach/widgets'
import { capitalize } from '@trainingai/shared/format/capitalize'
import { WIDGET_TOOL_NAMES } from '@trainingai/shared/coach/widgets'
import { formatDateDisplay, isCalendarDate } from '@trainingai/shared/date-utils'
import {
  dateParts, labelNamesDay, labelNamesMonth, labelNamesWeekdayOf, monthYear, readLabel, tidy,
  ACCEPTED_DATE_FORMS, type DateParts, type LabelParts,
} from './chart-labels'
import {
  hasWord, labelNamesField, namesWithDigits, parentWords, plainFieldName, stripUnit, unitForKey,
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
  findSwapCandidates: 'your exercise options',
}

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
  fields: Record<string, number | null>
  unit: string | null
}
type RowSet = { tool: string; path: string; key: string | null; owner: string | null; rows: Row[] }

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
    subject: subject?.value ?? null,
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
function rowSetsIn(node: unknown, tool: string, path: string, key: string | null, owner: string | null, out: RowSet[]): void {
  if (Array.isArray(node)) {
    if (node.length >= 2 && node.every(isPlainObject)) {
      out.push({ tool, path, key, owner, rows: node.map(o => rowOf(o as Record<string, unknown>, null)) })
    }
    node.forEach((item, i) => rowSetsIn(item, tool, `${path}[${i}]`, key, owner, out))
    return
  }
  if (!isPlainObject(node)) return
  const entries = Object.entries(node)
  const here = firstString(node, [...NAME_KEYS, 'label'])?.value ?? owner
  if (isMapOfObjects(entries)) {
    out.push({ tool, path, key, owner: here, rows: entries.filter(([, v]) => isPlainObject(v)).map(([k, v]) => rowOf(v as Record<string, unknown>, k)) })
  }
  for (const [k, v] of entries) rowSetsIn(v, tool, path ? `${path}.${k}` : k, k, here, out)
}

function rowSetsReadThisTurn(messages: ModelMessage[]): RowSet[] {
  const out: RowSet[] = []
  for (const r of readResultsThisTurn(messages)) rowSetsIn(r.value, r.tool, '', null, null, out)
  return out
}

/** A stretch of rows a series may be, and how its labels were read. */
type By = 'date' | 'period' | 'name'
type Candidate = { set: RowSet; fields: string[]; rows: Row[]; by: By; signature: string }

type SeriesFailure =
  | { kind: 'values' }
  | { kind: 'labels' }
  | { kind: 'gaps' }
  | { kind: 'ambiguous' }
  | { kind: 'subjects'; names: string[] }
  | { kind: 'series-name'; series: string; other: string }
type SeriesVerdict = { ok: true; match: Candidate } | { ok: false; failure: SeriesFailure }

const numericFields = (set: RowSet) => [...new Set(set.rows.flatMap(r => Object.entries(r.fields).filter(([, v]) => typeof v === 'number').map(([k]) => k)))]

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

/** One field for each dataset: the combinations of the candidates (a few at most). */
function assignments(perDataset: string[][]): string[][] {
  let out: string[][] = [[]]
  for (const options of perDataset) out = out.flatMap(a => options.map(f => [...a, f]))
  return out.slice(0, 400)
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

/** Every stretch of `rows` whose values are the datasets' data (one field each) and whose labels fit.
 *  `seen` holds the signatures of the stretches found so far; with two there is nothing more to learn. */
function scan(set: RowSet, rows: Row[], fields: string[], datas: number[][], labels: string[], parts: LabelParts[], tl: string[], seen: Set<string>, valuesOnly = false): Scan {
  const joint = rows.filter(r => fields.every(f => typeof r.fields[f] === 'number'))
  const n = labels.length
  const out: Scan = { runs: [], valuesMatched: false }
  const fit = (run: Row[]): By | null => {
    if (run.every((r, i) => r.dp != null && labelNamesDay(parts[i], r.dp))) return 'date'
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
        out.runs.push({ set, fields, rows: run, by, signature })
        seen.add(signature)
        if (seen.size > 1) return out
      }
    }
  }
  return out
}

const rowKey = (r: Row, by: By) => (by === 'date' ? r.date : by === 'period' ? `${r.period?.y}-${r.period?.m}` : r.name) ?? ''
const signatureOf = (set: RowSet, run: Row[], by: By) => `${by}|${set.owner ?? ''}|${run.map(r => `${tidy(r.subject ?? '')}@${rowKey(r, by)}`).join(',')}`

/** Each dataset must be one field of one row set, and all datasets the same rows. */
function matchSeries(chart: ChartArgs, sets: RowSet[]): SeriesVerdict {
  const labels = chart.labels
  if (labels.length === 0) return { ok: false, failure: { kind: 'values' } }
  const parts = labels.map(readLabel)
  const tl = labels.map(tidy)
  const datas = chart.datasets.map(d => d.data)
  const found: Candidate[] = []
  let valuesMatched = false
  let mixed: string[] | null = null
  let gaps = false
  const seen = new Set<string>()

  for (const set of sets) {
    const perDataset = chart.datasets.map(d => numericFields(set).filter(f => inColumn(set.rows, f, d.data)))
    if (perDataset.some(c => c.length === 0)) continue
    const groups = subjectGroups(set)
    const before: boolean = valuesMatched
    for (const fields of assignments(perDataset)) {
      if (seen.size > 1) break
      for (const group of groups) {
        const r = scan(set, group, fields, datas, labels, parts, tl, seen)
        valuesMatched ||= r.valuesMatched
        // Name labels run over the rows as the result has them, never within one subject's share of them.
        found.push(...r.runs.filter(c => groups.length === 1 || c.by !== 'name'))
      }
      if (groups.length > 1) {
        const whole = scan(set, set.rows, fields, datas, labels, parts, tl, seen)
        valuesMatched ||= whole.valuesMatched
        found.push(...whole.runs.filter(c => c.by === 'name'))
        if (whole.runs.some(c => c.by !== 'name')) mixed = [...new Set(set.rows.map(r => r.subject).filter((n): n is string => !!n))]
      }
    }
    // Each series is a stretch of this array's rows by itself, but not the same stretch: different empty days.
    if (!valuesMatched && before === valuesMatched && chart.datasets.length > 1 && chart.datasets.every(d =>
      numericFields(set).some(f => groups.some(g => scan(set, g, [f], [d.data], labels, parts, tl, seen, true).valuesMatched)))) gaps = true
  }

  if (found.length === 0) {
    if (mixed) return { ok: false, failure: { kind: 'subjects', names: mixed } }
    if (gaps) return { ok: false, failure: { kind: 'gaps' } }
    return { ok: false, failure: { kind: valuesMatched ? 'labels' : 'values' } }
  }

  // The labels must fit exactly one stretch of rows. The same rows found in two arrays are one stretch.
  if (new Set(found.map(c => c.signature)).size > 1) return { ok: false, failure: { kind: 'ambiguous' } }

  // Equal values in two arrays (`overnightHrvMs` and `hrvMs`): the series name picks, else the plainer name.
  const nameOf = (c: Candidate) => c.fields.map(f => plainFieldName(f, c.set.key) ?? '')
  const score = (c: Candidate) => chart.datasets.reduce((n, d, i) => n + (labelNamesField(d.label, c.fields[i], c.set.key, null) ? 1 : 0), 0)
  const best = [...found].sort((a, b) => score(b) - score(a) || nameOf(a).join().length - nameOf(b).join().length)[0]

  // A series named for another field of the same rows is a wrong name, not a label.
  const others = numericFields(best.set)
  for (let i = 0; i < chart.datasets.length; i++) {
    const series = chart.datasets[i].label
    if (labelNamesField(series, best.fields[i], best.set.key, null)) continue
    const other = others.find(g => g !== best.fields[i] && labelNamesField(series, g, best.set.key, null))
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
}

function pointsIn(node: unknown, tool: string, result: number, above: string[], parentKey: string | null, fromMap: boolean, out: Point[]): void {
  if (Array.isArray(node)) {
    if (node.length === 1) pointsIn(node[0], tool, result, above, parentKey, fromMap, out)
    return
  }
  if (!isPlainObject(node)) return
  const own = NAME_KEYS.map(k => node[k]).filter((v): v is string => typeof v === 'string' && v.trim() !== '').map(tidy)
  const subjects = [...above, ...own]
  const entries = Object.entries(node)
  const unit = typeof node.unit === 'string' && /^kg\b/i.test(node.unit) ? 'kg' : null
  for (const [k, v] of entries) {
    if (typeof v === 'number' && Number.isFinite(v)) out.push({ tool, result, key: k, value: v, parent: node, parentKey, subjects, unit, fromMap })
  }
  const isMap = isMapOfObjects(entries)
  for (const [k, v] of entries) {
    pointsIn(v, tool, result, isMap && isPlainObject(v) ? [...subjects, tidy(k)] : subjects, k, isMap && isPlainObject(v), out)
  }
}

function pointsReadThisTurn(messages: ModelMessage[]): Point[] {
  const out: Point[] = []
  readResultsThisTurn(messages).forEach((r, i) => pointsIn(r.value, r.tool, i, [], null, false, out))
  return out
}

type ScalarFailure = { kind: 'labels' | 'values' } | { kind: 'parent'; field: string; words: string[]; right: string | null; wrong: string | null }
type ScalarVerdict = { ok: true; points: Point[][] } | { ok: false; failure: ScalarFailure }

/** The word the chart's own text gives a figure's parent: found in its label or its series name. */
function parentCheck(p: Point, all: Point[], evidence: string, title: string): ScalarFailure | null {
  if (p.fromMap) return null
  const siblings = all.filter(q => q.result === p.result && q.key === p.key && q.parent !== p.parent && !q.fromMap)
  if (siblings.length === 0) return null
  const mine = parentWords(p.parentKey)
  const theirs = [...new Set(siblings.flatMap(q => parentWords(q.parentKey)))].filter(w => !mine.includes(w))
  const wrong = theirs.find(w => hasWord(evidence, w)) ?? null
  const right = mine.find(w => hasWord(evidence, w)) ?? null
  const titleWrong = theirs.find(w => hasWord(title, w) && !mine.some(m => hasWord(title, m))) ?? null
  const field = plainFieldName(p.key, p.parentKey) ?? p.key
  if (mine.length > 0 && !right) return { kind: 'parent', field, words: [...new Set([...mine.slice(0, 1), ...siblings.flatMap(q => parentWords(q.parentKey).slice(0, 1))])], right: mine[0], wrong }
  if (wrong || titleWrong) return { kind: 'parent', field, words: [], right: mine[0] ?? null, wrong: wrong ?? titleWrong }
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
    const fit = groups.map(g => candidates.map(c => c.find(g))).find(pick => pick.every(Boolean))
    if (!fit) return { ok: false, failure: { kind: 'labels' } }
    const picked = fit as Point[]
    for (let i = 0; i < picked.length; i++) {
      const failure = parentCheck(picked[i], points, `${labels[i]} ${series}`, title)
      if (failure) return { ok: false, failure }
    }
    chosen.push(picked)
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
  for (const word of parentWords(p.parentKey)) {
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
  const verdict = matchSeries(chart, rowSetsReadThisTurn(messages))
  if (!verdict.ok) {
    // A bar or pie of a handful of single figures (a lift's 1RM across lifts, one day's macros) is not a series.
    const points = chart.chartType === 'line' ? [] : pointsReadThisTurn(messages)
    const scalars = chart.chartType === 'line' ? null : matchScalars(chart, points)
    if (scalars?.ok) return scalarOutput(scalars.points, points)
    if (scalars && !scalars.ok && scalars.failure.kind === 'parent') return { ok: false, message: parentRefusal(scalars.failure) }
    const seriesValuesMatched = verdict.failure.kind !== 'values'
    if (!seriesValuesMatched && scalars && !scalars.ok && scalars.failure.kind === 'labels') return { ok: false, message: FIGURE_LABELS }
    return { ok: false, message: seriesRefusal(verdict.failure) }
  }

  const { match } = verdict
  const set = match.set
  const names = [...new Set(match.fields.map(f => plainFieldName(f, set.key)).filter((n): n is string => n != null))]
  const subject = match.rows[0].subject ?? set.owner
  const label = [subject && match.by !== 'name' ? subject : null, names.join(' and ') || null].filter(Boolean).join(' ')
  const range = rangeOf(match)
  // One unit only when every series reads in it; mixed or unnamed sources show none.
  const units = match.fields.map(f => new Set([unitForKey(f) ?? match.rows[0]?.unit].filter((u): u is string => !!u)))
  const common = [...units[0]].filter(u => units.every(s => s.has(u)))
  const unit = common.length === 1 ? common[0] : undefined
  const detail = [label || null, range].filter(Boolean).join(', ')
  return {
    ok: true,
    output: {
      status: 'shown', checked: true,
      source: `From ${SOURCE_WORDS[set.tool] ?? 'your data'}${detail ? `: ${detail}` : ''}`,
      ...(unit ? { unit } : {}),
    },
  }
}

function scalarOutput(chosen: Point[][], all: Point[]): ChartVerdict {
  const used = chosen.flat()
  const phrases = [...new Set([...new Set(used.map(p => p.tool))].map(t => SOURCE_WORDS[t] ?? 'your data'))]
  const names = [...new Set(used.map(p => plainFieldName(p.key, p.parentKey)).filter((n): n is string => n != null))]
  // The word of the object a figure is from, printed when the same field is under another object too.
  const shared = (p: Point) => !p.fromMap && all.some(q => q.result === p.result && q.key === p.key && q.parent !== p.parent && !q.fromMap)
  const words = [...new Set(used.filter(p => shared(p) && parentWords(p.parentKey).length > 0).map(p => parentWords(p.parentKey)[0]))]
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
function rangeOf(match: Candidate): string | null {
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
  const years = first.slice(0, 4) !== last.slice(0, 4) || days >= 365
  const show = (d: string) => `${formatDateDisplay(d)}${years ? ` ${d.slice(0, 4)}` : ''}`
  return first === last ? formatDateDisplay(first) : `${show(first)} to ${show(last)}`
}

const FIGURE_LABELS =
  'Name each figure by its field or its subject: the field\'s plain name (for example "Protein", "Estimated 1RM", with its unit if you like) ' +
  'or the lift or item it belongs to, one different label each. Or answer in words.'

function seriesRefusal(f: SeriesFailure): string {
  switch (f.kind) {
    case 'gaps':
      return 'These two series have different empty days: chart the days where both have a value, or one at a time.'
    case 'ambiguous':
      return 'These labels fit more than one stretch of the rows. Label every point with its date (for example 2026-12-01 or 1 Dec), so only one stretch fits.'
    case 'subjects':
      return `These rows are for more than one ${f.names.length > 2 ? 'subject' : 'exercise'} (${f.names.slice(0, 4).join(', ')}). Chart the rows of one of them, with none skipped, and label with its dates.`
    case 'series-name':
      return `The series "${f.series}" holds ${f.other === f.series ? 'another field' : 'values of another field than ' + f.other}. Name each series for the field its values are from.`
    case 'labels':
      return `The labels do not match the rows these values come from. Label each value with its row's own date, in the same order as the values: ${ACCEPTED_DATE_FORMS}. Or with the row's own name where rows have names.`
    default:
      return 'These values are not one field of one tool result, in the order the tool returned them. Chart one field (for example every `weightKg`) across consecutive rows, ' +
        'skipping none that has a value, or a few single figures; never mix fields or work anything out. Or answer in words.'
  }
}

function parentRefusal(f: Extract<ScalarFailure, { kind: 'parent' }>): string {
  const right = f.right ? ` These values are the ${f.right} figures.` : ''
  if (f.wrong) return `"${f.wrong}" is the wrong word for these ${f.field} values.${right} Say which each value is from in its label or series name, with the right word.`
  return `${capitalize(f.field)} is in more than one part of the result (${f.words.join(' and ')}). Say which each value is from in its label or series name.${right}`
}
