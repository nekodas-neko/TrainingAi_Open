/**
 * The one rule for what a day's stored step count becomes when another count arrives (#5238).
 * The server applies it to `body_metrics.steps`; the phone applies its client half to a queued entry.
 *
 * - **While the day is still on**, a count only grows: across devices the larger one is kept,
 *   whichever source is ranked higher. A source may still revise its own figure.
 * - **A number typed during the day** that is at or above the devices' count is a floor: the day
 *   grows past it when a device does. One below it is a correction and stays exact.
 * - **A finished day** follows the source ladder, as before. A number typed for one is exact.
 *
 * The result is written down, so a day does not change by itself at midnight.
 */
import { sourceRank } from './source-rank'

/**
 * What the rule keeps beside the count, as extra keys of the row's `source_map`.
 * `steps_device`/`steps_device_source` are the devices' own count while a typed number is stored;
 * `steps_floor` is a typed floor.
 */
export interface StepLedger {
  steps_device?: string
  steps_device_source?: string
  steps_floor?: string
}
export const STEP_LEDGER_KEYS = ['steps_device', 'steps_device_source', 'steps_floor'] as const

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

/** The devices' own count behind a stored state, or null when none has arrived. */
function deviceReading(stored: DayStepState): Reading | null {
  if (stored.steps != null && stored.source !== 'manual' && stored.ledger.steps_floor == null) {
    return { steps: stored.steps, source: stored.source }
  }
  const steps = figure(stored.ledger.steps_device)
  return steps == null ? null : { steps, source: stored.ledger.steps_device_source ?? null }
}

function compose(device: Reading | null, floor: number | null): DayStepState {
  if (floor == null) return { steps: device?.steps ?? null, source: device?.source ?? null, ledger: {} }
  const passed = device != null && device.steps >= floor
  return {
    steps: passed ? device.steps : floor,
    source: passed ? device.source : 'manual',
    ledger: { steps_floor: String(floor), ...deviceKeys(device) },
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

export function mergeDaySteps({ stored, incoming, day, today, ouraCloudFrom }: MergeStepsInput): DayStepState {
  const finished = day < today
  const device = deviceReading(stored)
  const floor = figure(stored.ledger.steps_floor)

  if (incoming.source === 'manual') {
    if (finished) return { steps: incoming.steps, source: 'manual', ledger: {} }
    const devices = incoming.deviceSeen ?? device?.steps ?? null
    if (devices != null && incoming.steps < devices) {
      return { steps: incoming.steps, source: 'manual', ledger: deviceKeys(device) }
    }
    return compose(device, incoming.steps)
  }

  const larger = !finished && device != null && device.source !== incoming.source
    ? incoming.steps > device.steps
      || (incoming.steps === device.steps && sourceRank(incoming.source) > sourceRank(device.source))
    : null
  const taken = device == null || (larger ?? replaces(incoming.source, device.source, day, ouraCloudFrom))
  const next: Reading = taken ? { steps: incoming.steps, source: incoming.source } : device

  // A typed correction stands; the devices' count is still followed for the next time it is retyped.
  if (stored.source === 'manual' && floor == null) return { ...stored, ledger: deviceKeys(next) }
  return compose(next, floor)
}

/**
 * The day after a device takes back the count it had sent (a deleted record). Nothing changes
 * unless the stored devices' count is that source's and that figure.
 */
export function withdrawDeviceSteps(stored: DayStepState, source: string, steps: number): DayStepState {
  const device = deviceReading(stored)
  if (device?.source !== source || device.steps !== steps) return stored
  if (stored.source === 'manual' && stored.ledger.steps_floor == null) return { ...stored, ledger: {} }
  return compose(null, figure(stored.ledger.steps_floor))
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
