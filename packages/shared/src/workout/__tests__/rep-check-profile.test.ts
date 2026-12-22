// The rep check picks its analysis from the logged equipment and a named shape, never a lift name.
import { describe, it, expect } from 'vitest'
import {
  LANDMARK_NAMES,
  cleanTrack,
  isVisible,
  pointPx,
  type LandmarkFrame,
  type Landmark,
} from '@trainingai/shared/workout/rep-check/landmarks'
import { formEquipmentClassOf, profileFor } from '@trainingai/shared/workout/rep-check/profile'

const pt = (x: number, y: number, visibility = 1): Landmark => ({ x, y, visibility })
function frame(tMs: number): LandmarkFrame {
  const points = Object.fromEntries(LANDMARK_NAMES.map(n => [n, pt(0.5, 0.5)])) as LandmarkFrame['points']
  return { tMs, points }
}

describe('landmark track', () => {
  it('names the 33 MediaPipe points, each once', () => {
    expect(LANDMARK_NAMES).toHaveLength(33)
    expect(new Set(LANDMARK_NAMES).size).toBe(33)
    expect(LANDMARK_NAMES).toContain('left_wrist')
    expect(LANDMARK_NAMES).toContain('right_foot_index')
  })

  it('cleanTrack sorts by time, drops repeated and non-finite times, and leaves its input alone', () => {
    const input = [frame(200), frame(0), frame(100), frame(100), frame(Number.NaN)]
    const out = cleanTrack(input)
    expect(out.map(f => f.tMs)).toEqual([0, 100, 200])
    expect(input.map(f => f.tMs)).toEqual([200, 0, 100, 100, Number.NaN])
  })

  it('isVisible refuses low visibility and non-finite coordinates', () => {
    expect(isVisible(pt(0.1, 0.2, 0.9), 0.5)).toBe(true)
    expect(isVisible(pt(0.1, 0.2, 0.4), 0.5)).toBe(false)
    expect(isVisible(pt(Number.NaN, 0.2, 1), 0.5)).toBe(false)
    expect(isVisible(undefined, 0.5)).toBe(false)
  })

  it('pointPx scales normalised coordinates by the frame size, x by width and y by height', () => {
    expect(pointPx(pt(0.5, 0.25), { widthPx: 1000, heightPx: 2000 })).toEqual({ x: 500, y: 500 })
  })
})

describe('profile from logged equipment', () => {
  it('separates dumbbell, kettlebell and machine, which the time model lumps together', () => {
    expect(formEquipmentClassOf(['dumbbell'])).toBe('dumbbell')
    expect(formEquipmentClassOf(['kettlebell'])).toBe('kettlebell')
    expect(formEquipmentClassOf(['machine'])).toBe('machine')
    expect(formEquipmentClassOf(['cable'])).toBe('machine')
  })

  it('agrees with equipmentClassOf on barbell, bodyweight and unknown', () => {
    expect(formEquipmentClassOf(['barbell'])).toBe('barbell')
    expect(formEquipmentClassOf(['bodyweight'])).toBe('bodyweight')
    expect(formEquipmentClassOf([])).toBe('unknown')
  })

  it('resolves a multi-tag list the same way whatever the order', () => {
    expect(formEquipmentClassOf(['bodyweight', 'barbell'])).toBe('barbell')
    expect(formEquipmentClassOf(['barbell', 'bodyweight'])).toBe('barbell')
    expect(formEquipmentClassOf(['dumbbell', 'bodyweight'])).toBe('dumbbell')
    expect(formEquipmentClassOf(['bodyweight', 'dumbbell'])).toBe('dumbbell')
  })

  it('treats an unrecognised tag as unknown and ignores case', () => {
    expect(formEquipmentClassOf(['sandbag'])).toBe('unknown')
    expect(formEquipmentClassOf(['Barbell'])).toBe('barbell')
  })

  it('offers a wrist midpoint for a bar, two paths for dumbbells, and none for a machine', () => {
    expect(profileFor(['barbell']).path).toBe('wrist_midpoint')
    expect(profileFor(['dumbbell']).path).toBe('each_wrist')
    expect(profileFor(['machine']).path).toBe('none')
    expect(profileFor([]).path).toBe('wrist_midpoint')
  })

  it('defaults to the generic up/down shape and takes the press shape only when asked', () => {
    expect(profileFor(['barbell']).shape).toBe('up_down')
    expect(profileFor(['barbell'], 'overhead_press').shape).toBe('overhead_press')
  })
})
