// Which analysis a lift gets. Chosen from the exercise's logged equipment and a movement shape the
// caller names, never from a lift name (plan section 5.5: "the lift should not matter").
//
// `equipmentClassOf` already turns the logged equipment tags into barbell / standard / bodyweight /
// unknown for the time model. The form check needs dumbbell, kettlebell and machine apart from
// each other, so this is the finer cut over the SAME tag strings. The coarse class is reused for the
// barbell, bodyweight and unknown cases rather than re-deciding them.

import { equipmentClassOf } from '@trainingai/shared/workout/time-audit'

export type FormEquipmentClass =
  | 'barbell'
  | 'dumbbell'
  | 'kettlebell'
  | 'bodyweight'
  | 'machine'
  | 'unknown'

/** The movement the phases are named for. `overhead_press` is dip, drive, lockout, lowering;
 *  `up_down` is the generic rise and return that any other lift gets. */
export type RepShape = 'overhead_press' | 'up_down'

export type PathMode = 'wrist_midpoint' | 'each_wrist' | 'none'

export interface RepCheckProfile {
  equipmentClass: FormEquipmentClass
  shape: RepShape
  /** What path is drawn. A barbell is one path from the wrist midpoint (the hands are on the bar);
   *  dumbbells are two. A machine's path is the machine's, so none is offered. */
  path: PathMode
}

/**
 * The form class for a logged equipment list. Multi-tag lists resolve the same way every time:
 * a barbell wins (as in `equipmentClassOf`), then dumbbell, kettlebell, machine/cable, and a list
 * of only bodyweight is bodyweight. An empty or unrecognised list is `unknown`, which still gets
 * the wrist midpoint (about one exercise in seven is untagged).
 */
export function formEquipmentClassOf(equipment: readonly string[]): FormEquipmentClass {
  const tags = equipment.map(e => e.trim().toLowerCase())
  const coarse = equipmentClassOf(tags)
  if (coarse === 'unknown') return 'unknown'
  if (coarse === 'barbell') return 'barbell'
  if (coarse === 'bodyweight') return 'bodyweight'
  if (tags.includes('dumbbell')) return 'dumbbell'
  if (tags.includes('kettlebell')) return 'kettlebell'
  if (tags.includes('machine') || tags.includes('cable')) return 'machine'
  return 'unknown'
}

const PATH_BY_CLASS: Record<FormEquipmentClass, PathMode> = {
  barbell: 'wrist_midpoint',
  dumbbell: 'each_wrist',
  kettlebell: 'wrist_midpoint',
  bodyweight: 'wrist_midpoint',
  machine: 'none',
  unknown: 'wrist_midpoint',
}

export function profileFor(
  equipment: readonly string[],
  shape: RepShape = 'up_down',
): RepCheckProfile {
  const equipmentClass = formEquipmentClassOf(equipment)
  return { equipmentClass, shape, path: PATH_BY_CLASS[equipmentClass] }
}
