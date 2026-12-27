// #5236: a reading above the expected maximum counts towards the observed maximum only when
// readings on two different local days are above it. All numbers are made up: the expected maximum
// is 180 (age 40), a hard day sits at or under it, a false run reads about twice the level.
import { describe, it, expect } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'
import { CORROBORATION, observedHrFromCounts, type HrCount } from '../observed-hr'
import { resolveHrProfile } from '../hr-profile'

const EXPECTED = 180
const profile = (rows: HrCount[]) => observedHrFromCounts(rows, { expectedMax: EXPECTED })
/** An ordinary window: plenty of rest, and a hardest effort well under the expected maximum. */
const usual: HrCount[] = [[60, 500, null], [90, 200, null], [165, 30, null]]

describe('the observed maximum and a day above the expected maximum', () => {
  it('ignores a false run at twice the level on one day', () => {
    expect(profile([...usual, [178, 3, null], [200, 48, '2030-03-04']]).max).toBe(165)
  })

  it('counts the same height once a second day reaches it', () => {
    expect(profile([...usual, [200, 48, '2030-03-04'], [200, 48, '2030-03-19']]).max).toBe(200)
  })

  it('a second day with one stray reading does not vouch', () => {
    for (const stray of [1, CORROBORATION - 1]) {
      expect(profile([...usual, [200, 48, '2030-03-04'], [200, stray, '2030-03-19']]).max).toBe(165)
    }
    expect(profile([...usual, [200, 48, '2030-03-04'], [200, CORROBORATION, '2030-03-19']]).max).toBe(200)
  })

  it('counts a day\'s readings above the expected maximum together, across bpm values', () => {
    const split: HrCount[] = [[181, 2, '2030-03-19'], [190, 3, '2030-03-19'], [200, 48, '2030-03-04']]
    expect(profile([...usual, ...split]).max).toBe(200)
  })

  it('does not let strays on several days add up to a maximum', () => {
    const strays = [1, 2, 3, 4, 5, 6].map((d): HrCount => [200, 1, `2030-03-0${d}`])
    expect(profile([...usual, ...strays]).max).toBe(165)
  })

  it('keeps the left-out day\'s other readings', () => {
    expect(profile([...usual, [176, 9, null], [200, 48, '2030-03-04']]).max).toBe(176)
  })

  it('leaves a real hard day exactly at the expected maximum unchanged', () => {
    const rows: HrCount[] = [...usual, [EXPECTED, 40, null]]
    expect(profile(rows)).toEqual(observedHrFromCounts(rows))
    expect(profile(rows).max).toBe(EXPECTED)
  })

  it('leaves someone who reaches a higher true maximum on two days as they were', () => {
    const rows: HrCount[] = [...usual, [188, 40, '2030-03-04'], [191, 12, '2030-03-19']]
    expect(profile(rows).max).toBe(observedHrFromCounts(rows).max)
  })

  it('changes nothing but the maximum', () => {
    const rows: HrCount[] = [...usual, [200, 48, '2030-03-04'], [255, 2, '2030-03-04']]
    const { max: before, ...rest } = observedHrFromCounts(rows)
    const { max: after, ...kept } = profile(rows)
    expect(before).toBe(200)
    expect(after).toBe(165)
    expect(kept).toEqual(rest)
    expect(kept.highestPlausible).toBe(200)
  })
})

describe('resolveHrProfile hands the age estimate to the observed read', () => {
  const resolve = (rows: HrCount[], dob: string | null) => {
    const seen: (number | undefined)[] = []
    const repo = {
      getUserById: async () => ({ dateOfBirth: dob }),
      listBodyMetrics: async () => [],
      getObservedHrProfile: async (...args: unknown[]) => {
        seen.push(args[4] as number | undefined)
        return observedHrFromCounts(rows, { expectedMax: args[4] as number | undefined })
      },
    } as unknown as WorkoutRepository
    return resolveHrProfile(repo, 'u', 'Australia/Brisbane').then(p => ({ p, seen }))
  }

  it('so one false day moves neither the zones\' ceiling nor the walk anchor', async () => {
    const { p, seen } = await resolve([...usual, [200, 48, '2030-03-04']], null)
    expect(seen).toEqual([190]) // no age: what resolveMaxHr is given
    expect(p.observedMax).toBe(165)
    expect(p.maxHr).toBe(190)
    expect(p.targetAnchorMax).toBe(165)
  })
})
