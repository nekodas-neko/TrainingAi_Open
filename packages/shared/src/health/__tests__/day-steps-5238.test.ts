// #5238: a day's step count neither falls when a second source reports late nor freezes when typed.
import { describe, it, expect } from 'vitest'
import { knownDeviceSteps, mergeDaySteps, typedStepsShown, withdrawDeviceSteps, type DayStepState } from '../day-steps'

const TODAY = '2026-03-10'
const YESTERDAY = '2026-03-09'
const EMPTY: DayStepState = { steps: null, source: null, ledger: {} }

type Arrival = [steps: number, source: string, deviceSeen?: number]
const run = (arrivals: Arrival[], day = TODAY, today = TODAY, from = EMPTY) =>
  arrivals.reduce((stored, [steps, source, deviceSeen]) =>
    mergeDaySteps({ stored, incoming: { steps, source, deviceSeen }, day, today }), from)

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items]
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]))
}

describe('two sources today', () => {
  it('shows the larger in every order', () => {
    const arrivals: Arrival[] = [[8000, 'health_connect'], [3100, 'oura_cloud'], [5200, 'health_connect_native']]
    for (const order of permutations(arrivals)) {
      expect(run(order), JSON.stringify(order)).toMatchObject({ steps: 8000, source: 'health_connect' })
    }
  })

  it('does not fall when the higher-ranked source syncs late, and keeps growing', () => {
    expect(run([[8000, 'health_connect'], [3100, 'oura_cloud']]).steps).toBe(8000)
    expect(run([[8000, 'health_connect'], [3100, 'oura_cloud'], [8400, 'health_connect']]).steps).toBe(8400)
  })

  it('lets a source revise its own figure', () => {
    expect(run([[8000, 'health_connect'], [7900, 'health_connect']]).steps).toBe(7900)
  })

  it('names the higher-ranked source on a tie, in either order', () => {
    expect(run([[8000, 'health_connect'], [8000, 'oura_cloud']]).source).toBe('oura_cloud')
    expect(run([[8000, 'oura_cloud'], [8000, 'health_connect']]).source).toBe('oura_cloud')
  })
})

describe('a finished day', () => {
  it('keeps the source ladder', () => {
    expect(run([[8000, 'health_connect'], [3100, 'oura_cloud']], YESTERDAY).steps).toBe(3100)
    expect(run([[3100, 'oura_cloud'], [8000, 'health_connect']], YESTERDAY).steps).toBe(3100)
  })

  it('takes a number typed for it exactly, higher or lower', () => {
    for (const typed of [2000, 9000]) {
      expect(run([[5000, 'health_connect'], [typed, 'manual']], YESTERDAY))
        .toEqual({ steps: typed, source: 'manual', ledger: {} })
      expect(run([[5000, 'health_connect'], [typed, 'manual'], [12000, 'health_connect']], YESTERDAY).steps).toBe(typed)
    }
  })

  it('does not change by itself at midnight', () => {
    const atNight = run([[8000, 'health_connect'], [3100, 'oura_cloud']])
    // Nothing runs at midnight: the stored state is what yesterday reads.
    expect(atNight.steps).toBe(8000)
    expect(run([[8000, 'health_connect']], TODAY, '2026-03-11', atNight).steps).toBe(8000)
  })
})

describe('each source keeps its own figure', () => {
  const TOMORROW = '2026-03-11'
  const after = (arrivals: Arrival[], from: DayStepState) => run(arrivals, TODAY, TOMORROW, from)
  const live = run([[10000, 'health_connect'], [8000, 'oura_cloud']])

  it('a re-send after midnight changes nothing', () => {
    expect(after([[8000, 'oura_cloud']], live)).toEqual(live)
    expect(after([[10000, 'health_connect']], live)).toEqual(live)
  })

  it('a source revising down leaves the day on the other\'s count', () => {
    expect(run([[5000, 'health_connect']], TODAY, TODAY, live)).toMatchObject({ steps: 8000, source: 'oura_cloud' })
    expect(after([[5000, 'health_connect']], live)).toMatchObject({ steps: 8000, source: 'oura_cloud' })
  })

  it('a deleted record takes only its own figure away', () => {
    expect(withdrawDeviceSteps(live, 'health_connect', 10000)).toMatchObject({ steps: 8000, source: 'oura_cloud' })
    expect(withdrawDeviceSteps(live, 'oura_cloud', 8000)).toMatchObject({ steps: 10000, source: 'health_connect' })
  })

  it('a first count from another source after midnight joins a day filled live', () => {
    const phone = run([[10000, 'health_connect']])
    expect(after([[8000, 'oura_cloud']], phone)).toMatchObject({ steps: 10000, source: 'health_connect' })
    expect(after([[11000, 'oura_cloud']], phone)).toMatchObject({ steps: 11000, source: 'oura_cloud' })
  })

  it('a typed floor or correction stands through a re-send the next morning', () => {
    const floor = run([[9000, 'manual']], TODAY, TODAY, run([[5000, 'health_connect'], [3000, 'oura_cloud']]))
    const passed = run([[9500, 'health_connect']], TODAY, TODAY, floor)
    expect(after([[3000, 'oura_cloud']], passed)).toEqual(passed)
    const corrected = run([[2000, 'manual']], TODAY, TODAY, live)
    expect(after([[8000, 'oura_cloud']], corrected)).toEqual(corrected)
  })

  it('the ring holds one figure, whichever path sent it', () => {
    const ring = (arrivals: Arrival[], ouraCloudFrom?: string) => arrivals.reduce((stored, [steps, source]) =>
      mergeDaySteps({ stored, incoming: { steps, source }, day: TODAY, today: TODAY, ouraCloudFrom }), EMPTY)
    // Before the switch the Bluetooth figure stands over the API's; from it, the other way round.
    for (const order of permutations<Arrival>([[9000, 'oura_cloud'], [7000, 'oura_ble']])) {
      expect(ring(order), JSON.stringify(order)).toMatchObject({ steps: 7000, source: 'oura_ble' })
      expect(ring(order, TODAY), JSON.stringify(order)).toMatchObject({ steps: 9000, source: 'oura_cloud' })
    }
  })
})

describe('a number typed during the day', () => {
  it('higher than the devices: a floor the day grows past', () => {
    const typed: Arrival[] = [[5000, 'health_connect'], [9000, 'manual']]
    expect(run(typed)).toMatchObject({ steps: 9000, source: 'manual' })
    expect(run([...typed, [7000, 'health_connect']]).steps).toBe(9000)
    expect(run([...typed, [9600, 'health_connect']])).toMatchObject({ steps: 9600, source: 'health_connect' })
    // The floor still holds if that source then revises its figure down.
    expect(run([...typed, [9600, 'health_connect'], [8800, 'health_connect']]).steps).toBe(9000)
  })

  it('higher than the devices, their final count arriving next morning: grows then too', () => {
    const evening = run([[5000, 'health_connect'], [9000, 'manual']])
    expect(run([[12000, 'health_connect']], TODAY, '2026-03-11', evening).steps).toBe(12000)
  })

  it('lower than the devices: a correction that stays exact', () => {
    const corrected = run([[8000, 'health_connect'], [3000, 'manual'], [8600, 'health_connect']])
    expect(corrected).toMatchObject({ steps: 3000, source: 'manual' })
    // Still below the devices on a second edit, still exact.
    expect(run([[3100, 'manual']], TODAY, TODAY, corrected).steps).toBe(3100)
  })

  it('equal to the devices: the day goes on as before', () => {
    expect(run([[5000, 'health_connect'], [5000, 'manual']])).toMatchObject({ steps: 5000, source: 'health_connect' })
    expect(run([[5000, 'health_connect'], [5000, 'manual'], [6000, 'health_connect']]).steps).toBe(6000)
  })

  it('typed before any device has reported: a floor', () => {
    expect(run([[4000, 'manual'], [2000, 'health_connect']]).steps).toBe(4000)
    expect(run([[4000, 'manual'], [6000, 'health_connect']]).steps).toBe(6000)
  })

  it('a mistyped high number can be typed again', () => {
    expect(run([[5000, 'health_connect'], [90000, 'manual'], [9000, 'manual']]).steps).toBe(9000)
    expect(run([[5000, 'health_connect'], [90000, 'manual'], [4000, 'manual'], [7000, 'health_connect']]).steps).toBe(4000)
  })

  it('typed offline below a server count the phone had not seen: still a floor', () => {
    // The phone showed 5000 and 6000 was typed; the server had 7000 when the entry arrived.
    expect(run([[7000, 'health_connect'], [6000, 'manual', 5000]])).toMatchObject({ steps: 7000, source: 'health_connect' })
    // The phone showed 5000 and 4000 was typed: a correction whatever the server holds.
    expect(run([[7000, 'health_connect'], [4000, 'manual', 5000]]).steps).toBe(4000)
  })
})

describe('a deleted device record', () => {
  it('leaves a typed floor standing', () => {
    const passed = run([[5000, 'health_connect_native'], [9000, 'manual'], [9500, 'health_connect_native']])
    expect(withdrawDeviceSteps(passed, 'health_connect_native', 9500)).toMatchObject({ steps: 9000, source: 'manual' })
  })

  it('leaves another source\'s count alone', () => {
    const stored = run([[8000, 'health_connect']])
    expect(withdrawDeviceSteps(stored, 'health_connect_native', 8000)).toBe(stored)
  })
})

describe('the phone before the server answers', () => {
  it('shows a floor over the devices and a correction exactly', () => {
    expect(typedStepsShown(9000, 5000, 5000)).toBe(9000)
    expect(typedStepsShown(6000, 5000, 7000)).toBe(7000)
    expect(typedStepsShown(3000, 5000, 7000)).toBe(3000)
  })

  it('knows the devices\' count only when the row says whose figure it holds', () => {
    expect(knownDeviceSteps({ steps: 8000, stepsSource: 'health_connect' })).toBe(8000)
    expect(knownDeviceSteps({ steps: 9500, deviceSteps: 8000, stepsSource: 'health_connect' })).toBe(8000)
    expect(knownDeviceSteps({ steps: 9000, stepsSource: 'manual', stepsDevice: 5000 })).toBe(5000)
    expect(knownDeviceSteps({ steps: 9000, stepsSource: 'manual' })).toBeNull()
    expect(knownDeviceSteps({ steps: 9000 })).toBeNull()
  })
})
