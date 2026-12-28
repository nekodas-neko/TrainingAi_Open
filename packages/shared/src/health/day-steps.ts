/**
 * The one rule for what a day's stored step count becomes when another count arrives (#5238).
 * The server applies it to `body_metrics.steps`; the phone applies its client half to a queued entry.
 *
 * - **Each device source keeps its own latest count** (`steps_by_<source>`), written by every device
 *   count that arrives while the day is on. The two paths to the ring share one.
 * - **A day that has those counts shows the largest**, before and after midnight, whatever is sent
 *   again and in whatever order. A source replaces only its own figure; a deleted record takes only
 *   its own away. So for someone with two step sources, a day tracked live ends on the larger count,
 *   not on the higher-ranked one.
 * - **A day without them** (first filled when it was already finished) follows the source ladder.
 * - **A number typed during the day** that is at or above the devices' count is a floor: the day
 *   grows past it when a device does. One below it is a correction and stays exact.
 * - **A number typed for a finished day** is exact.
 *
 * The result is written down, so a day does not change by itself at midnight.
 */
import { sourceRank } from './source-rank'

const DEVICE_SOURCES = ['health_connect', 'health_connect_native', 'apple_health', 'oura_cloud', 'oura_ble'] as const
type DeviceSource = (typeof DEVICE_SOURCES)[number]
const RING_SOURCES: readonly string[] = ['oura_cloud', 'oura_ble']

type SourceCounts = Partial<Record<`steps_by_${DeviceSource}`, string>>
const countKey = (source: string) => `steps_by_${source}` as keyof SourceCounts

/**
 * What the rule keeps beside the count, as extra keys of the row's `source_map`.
 * `steps_by_<source>` is each device source's latest count; `steps_device`/`steps_device_source` are
 * the devices' count while a typed number is stored; `steps_floor` is a typed floor.
 */
export interface StepLedger extends SourceCounts {
  steps_device?: string
  steps_device_source?: string
  steps_floor?: string
}
export const STEP_LEDGER_KEYS: readonly (keyof StepLedger)[] =
  ['steps_device', 'steps_device_source', 'steps_floor', ...DEVICE_SOURCES.map(countKey)]

export interface DayStepState {
  steps: number | null
  source: string | null
  ledger: StepLedger
}

interface Reading { steps: number; source: string | null }

const figure = (text: string | undefined): number | null => {
  const n = text == null ? NaN : Number(text)
  return Number.isFinite(n) ? n : null
}

function sourceCounts(ledger: StepLedger): SourceCounts {
  return Object.fromEntries(DEVICE_SOURCES.flatMap(source => {
    const count = ledger[countKey(source)]
    return count == null ? [] : [[countKey(source), count]]
  }))
}

/** The largest of the sources' counts; on a tie the higher-ranked source, then the first listed. */
function largest(counts: SourceCounts): Reading | null {
  let best: Reading | null = null
  for (const source of DEVICE_SOURCES) {
    const steps = figure(counts[countKey(source)])
    if (steps == null) continue
    if (!best || steps > best.steps || (steps === best.steps && sourceRank(source) > sourceRank(best.source))) {
      best = { steps, source }
    }
  }
  return best
}

/** The devices' own count behind a stored state, or null when none has arrived. */
function deviceReading(stored: DayStepState): Reading | null {
  const counted = largest(sourceCounts(stored.ledger))
  if (counted) return counted
  if (stored.steps != null && stored.source !== 'manual' && stored.ledger.steps_floor == null) {
    return { steps: stored.steps, source: stored.source }
  }
  const steps = figure(stored.ledger.steps_device)
  return steps == null ? null : { steps, source: stored.ledger.steps_device_source ?? null }
}

/**
 * The counts a day holds. A day still on that has a device count from before counts were kept per
 * source starts its list with it; a finished day without any is left to the ladder.
 */
function countsHeld(stored: DayStepState, finished: boolean): SourceCounts {
  const counts = sourceCounts(stored.ledger)
  if (finished || largest(counts)) return counts
  const device = deviceReading(stored)
  return device?.source ? { [countKey(device.source)]: String(device.steps) } : {}
}

function compose(counts: SourceCounts, device: Reading | null, floor: number | null): DayStepState {
  if (floor == null) return { steps: device?.steps ?? null, source: device?.source ?? null, ledger: { ...counts } }
  const passed = device != null && device.steps >= floor
  return {
    steps: passed ? device.steps : floor,
    source: passed ? device.source : 'manual',
    ledger: { steps_floor: String(floor), ...deviceKeys(device), ...counts },
  }
}

function deviceKeys(device: Reading | null): StepLedger {
  if (!device) return {}
  return { steps_device: String(device.steps), ...(device.source ? { steps_device_source: device.source } : {}) }
}

/** The source ladder, with the one by-day exception `mergeSet` has for the move to the Oura API. */
function replaces(incoming: string, stored: string | null, day: string, ouraCloudFrom: string | null | undefined): boolean {
  const switched = ouraCloudFrom != null && day >= ouraCloudFrom
  if (switched && incoming === 'oura_cloud' && stored === 'oura_ble') return true
  if (switched && incoming === 'oura_ble' && stored === 'oura_cloud') return false
  return sourceRank(incoming) >= sourceRank(stored)
}

export interface MergeStepsInput {
  stored: DayStepState
  incoming: {
    steps: number
    source: string
    /** For a typed number: the devices' count on the screen it was typed on, when the phone knew it. */
    deviceSeen?: number | null
  }
  day: string
  /** The user's local today. A day before it is finished. */
  today: string
  ouraCloudFrom?: string | null
}

/** `counts` with this source's figure replaced. The ring's two paths hold one figure between them. */
function withCount(
  counts: SourceCounts, incoming: Reading & { source: string }, day: string, ouraCloudFrom: string | null | undefined,
): SourceCounts {
  const next = { ...counts }
  if (RING_SOURCES.includes(incoming.source)) {
    const held = RING_SOURCES.find(source => next[countKey(source)] != null)
    if (held && !replaces(incoming.source, held, day, ouraCloudFrom)) return counts
    for (const source of RING_SOURCES) delete next[countKey(source)]
  }
  next[countKey(incoming.source)] = String(incoming.steps)
  return next
}

export function mergeDaySteps({ stored, incoming, day, today, ouraCloudFrom }: MergeStepsInput): DayStepState {
  const finished = day < today
  const device = deviceReading(stored)
  const floor = figure(stored.ledger.steps_floor)
  let counts = countsHeld(stored, finished)

  if (incoming.source === 'manual') {
    if (finished) return { steps: incoming.steps, source: 'manual', ledger: {} }
    const devices = incoming.deviceSeen ?? device?.steps ?? null
    if (devices != null && incoming.steps < devices) {
      return { steps: incoming.steps, source: 'manual', ledger: { ...deviceKeys(device), ...counts } }
    }
    return compose(counts, device, incoming.steps)
  }

  let next: Reading
  if (!finished || largest(counts)) {
    counts = withCount(counts, incoming, day, ouraCloudFrom)
    next = largest(counts) ?? incoming
  } else {
    next = device == null || replaces(incoming.source, device.source, day, ouraCloudFrom)
      ? { steps: incoming.steps, source: incoming.source }
      : device
  }

  // A typed correction stands; the devices' count is still followed for the next time it is retyped.
  if (stored.source === 'manual' && floor == null) return { ...stored, ledger: { ...deviceKeys(next), ...counts } }
  return compose(counts, next, floor)
}

/**
 * The day after a device takes back the count it had sent (a deleted record). Only that source's own
 * figure goes, and nothing changes unless the figure held is the one taken back.
 */
export function withdrawDeviceSteps(stored: DayStepState, source: string, steps: number): DayStepState {
  const counts = sourceCounts(stored.ledger)
  let device: Reading | null = null
  if (largest(counts)) {
    const key = countKey(source)
    if (figure(counts[key]) !== steps) return stored
    delete counts[key]
    device = largest(counts)
  } else {
    const held = deviceReading(stored)
    if (held?.source !== source || held.steps !== steps) return stored
  }
  const floor = figure(stored.ledger.steps_floor)
  if (stored.source === 'manual' && floor == null) return { ...stored, ledger: { ...deviceKeys(device), ...counts } }
  return compose(counts, device, floor)
}

/** A day's step fields as a body row carries them to the apps. */
export interface StepRow {
  steps?: number | null
  deviceSteps?: number | null
  stepsSource?: string | null
  stepsDevice?: number | null
}

/** The devices' own count as this row knows it, or null when it cannot tell. */
export function knownDeviceSteps(row: StepRow | null | undefined): number | null {
  if (row?.stepsDevice != null) return row.stepsDevice
  if (!row?.stepsSource || row.stepsSource === 'manual') return null
  return (row.deviceSteps !== undefined ? row.deviceSteps : row.steps) ?? null
}

/**
 * What a count typed for TODAY shows before the server has answered: exact when it is below the
 * devices' count the person was looking at, otherwise never under the devices' count.
 */
export function typedStepsShown(typed: number, deviceSeen: number | null | undefined, deviceNow: number | null): number {
  if (deviceSeen != null && typed < deviceSeen) return typed
  return Math.max(typed, deviceNow ?? 0)
}
