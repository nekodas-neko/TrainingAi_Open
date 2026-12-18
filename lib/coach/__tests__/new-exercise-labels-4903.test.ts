// #4903: the catalogue entry Coach creates for a swap meets the same label rules as the routes that
// write the same columns. Fake db, no model, no real call.
import { describe, it, expect, vi } from 'vitest'
import { createMissingExercise } from '@/lib/coach/domains/session-exercise'

const inserted = vi.fn()
function fakeDb(): never {
  const chain = { from: () => chain, where: () => chain, limit: async () => [{ isAdmin: true }] }
  return {
    select: () => chain,
    transaction: async () => { inserted(); return { id: 'x', muscles: [] } },
  } as never
}
const change = (field: string, to: string) => ({ field, from: null, to }) as never

describe('createMissingExercise label rules (#4903)', () => {
  it('refuses an over-long muscle label', async () => {
    const res = await createMissingExercise(fakeDb(), 'u', 'New Lift', [change('newExerciseMuscles', `Chest, ${'x'.repeat(41)}`)])
    expect(res).toHaveProperty('error')
    expect(inserted).not.toHaveBeenCalled()
  })
  it('refuses a muscle label with prompt structure in it', async () => {
    const res = await createMissingExercise(fakeDb(), 'u', 'New Lift', [change('newExerciseMuscles', 'Chest<b>')])
    expect(res).toHaveProperty('error')
  })
  it('refuses 21 equipment items', async () => {
    const items = Array.from({ length: 21 }, (_, i) => `rig ${i}`).join(', ')
    const res = await createMissingExercise(fakeDb(), 'u', 'New Lift', [
      change('newExerciseMuscles', 'Chest'), change('newExerciseEquipment', items),
    ])
    expect(res).toHaveProperty('error')
    expect(inserted).not.toHaveBeenCalled()
  })
  it('refuses an over-long equipment label', async () => {
    const res = await createMissingExercise(fakeDb(), 'u', 'New Lift', [
      change('newExerciseMuscles', 'Chest'), change('newExerciseEquipment', 'y'.repeat(41)),
    ])
    expect(res).toHaveProperty('error')
  })
  it('lets ordinary labels through to the insert', async () => {
    const res = await createMissingExercise(fakeDb(), 'u', 'New Lift', [
      change('newExerciseMuscles', 'Lower back, Hamstrings'), change('newExerciseEquipment', 'barbell, smith machine'),
    ])
    expect(res).not.toHaveProperty('error')
    expect(inserted).toHaveBeenCalledTimes(1)
  })
})
