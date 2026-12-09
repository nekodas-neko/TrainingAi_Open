import type { ModelMessage } from 'ai'
import type { ChartArgs, ChartOutput } from '@trainingai/shared/coach/widgets'
import { WIDGET_TOOL_NAMES } from '@trainingai/shared/coach/widgets'
import { formatDateDisplay, isCalendarDate } from '@trainingai/shared/date-utils'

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

/** Calendar days (`2026-11-26`) that appear as text in the results of the given tools. */
function datesReadFrom(messages: ModelMessage[], tools: Set<string>): Set<string> {
  const found = new Set<string>()
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      const m = /^(\d{4})[-/](\d{2})[-/](\d{2})(?!\d)/.exec(node)
      if (m) found.add(`${m[1]}-${m[2]}-${m[3]}`)
    } else if (Array.isArray(node)) node.forEach(walk)
    else if (node && typeof node === 'object') Object.values(node).forEach(walk)
  }
  for (const r of readResultsThisTurn(messages)) if (tools.has(r.tool)) walk(r.value)
  return found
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
  const tools: string[] = []
  const unitSets: Array<Set<string>> = []
  for (const dataset of chart.datasets) {
    for (const value of dataset.data) {
      // Credit the value to the first result that has it, in read order: a weight that is also a
      // 1RM is not "from your personal records".
      const match = leaves.find(l => sameAtPrecision(value, l.value))
      if (!match) {
        if (!missing.includes(String(value))) missing.push(String(value))
        continue
      }
      if (!tools.includes(match.tool)) tools.push(match.tool)
      unitSets.push(new Set(match.unit != null ? [match.unit] : []))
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

  // Name the tools the numbers came from. More than three reads as noise, so say "your data".
  const phrases = tools.map(t => SOURCE_WORDS[t] ?? 'your data').filter((p, i, all) => all.indexOf(p) === i)
  const from = phrases.length === 0 || phrases.length > 3 ? 'your data' : phrases.join(' and ')
  const range = dateRange(chart.labels, datesReadFrom(messages, new Set(tools)))
  // One unit only when every value could be read in it; mixed or unnamed sources show none.
  const common = unitSets.length === 0 ? [] : [...unitSets[0]].filter(u => unitSets.every(set => set.has(u)))
  const unit = common.length === 1 ? common[0] : undefined
  return {
    ok: true,
    output: { status: 'shown', checked: true, source: `From ${from}${range ? `, ${range}` : ''}`, ...(unit ? { unit } : {}) },
  }
}

/** "26 Nov to 8 Dec" when every label is a calendar day that also appears as a date in a credited result.
 *  Labels are the model's text, nobody checked them, so a label the tools never returned prints no range. */
function dateRange(labels: string[], readDates: Set<string>): string | null {
  if (!labels.every(l => /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(l) && isCalendarDate(l.replace(/\//g, '-')))) return null
  if (!labels.every(l => readDates.has(l.replace(/\//g, '-')))) return null
  const sorted = labels.map(l => l.replace(/\//g, '-')).sort()
  const [first, last] = [sorted[0], sorted[sorted.length - 1]]
  return first === last ? formatDateDisplay(first) : `${formatDateDisplay(first)} to ${formatDateDisplay(last)}`
}
