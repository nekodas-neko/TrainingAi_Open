// #4579 — one table of read names (`packages/shared/src/health/read-names.ts`). Every call that names a lost read takes
// its name from the table; a string literal passed instead fails here. The names an installed phone looks up are pinned,
// read from the phone's own table, so a rename that would make a held figure stop matching fails before it ships.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { READ, PHONE_MATCHED_READS } from '@trainingai/shared/health/read-names'
import { SWITCH_DAY_READ } from '@trainingai/shared/health/switch-day-read'
import { TREADMILL_STEPS_READ } from '@/lib/health/indoor-steps'
import { STORED_ROW_READS } from '@trainingai/shared/health/stored-row-reads'

/** A call that names a lost read, with the name written out as a string. */
export const NAMING_CALL = /(?<fn>\b(?:settle|lost|lostRead|soft|onDegraded|onReadFailure|lostToday|lostAt|failed\.add)\??\.?)\(\s*(?<q>['"`])(?<name>(?:(?!\k<q>).)*)\k<q>/g

export function literalReadNames(source: string): string[] {
  return [...source.matchAll(NAMING_CALL)].map(m => `${m.groups!.fn}(${m.groups!.q}${m.groups!.name}${m.groups!.q})`)
}

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__' || name === '.next' || name === '__check_fixture__') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) sources(path, out)
    else if (/\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

describe('the read-name table (#4579)', () => {
  it('the scanner sees a literal name in every call shape, and not a name from the table', () => {
    expect(literalReadNames(`reads.settle('goals', read, null)`)).toEqual([`settle('goals')`])
    expect(literalReadNames(`reads.lost("sleep")`)).toEqual([`lost("sleep")`])
    expect(literalReadNames(`failed.add('food')`)).toEqual([`failed.add('food')`])
    expect(literalReadNames(`.catch(soft('body fat', null))`)).toEqual([`soft('body fat')`])
    expect(literalReadNames(`onDegraded?.('movement')`)).toEqual([`onDegraded?.('movement')`])
    expect(literalReadNames(`reads.settle(READ.goals, read, null)`)).toEqual([])
    expect(literalReadNames(`reads.lost(name)`)).toEqual([])
    expect(literalReadNames('const lost = decayOnce(held)')).toEqual([])
  })

  it('no route or library passes a string literal as a read name', () => {
    const offenders: string[] = []
    const files = ['app', 'lib', 'packages/shared/src'].flatMap(d => sources(d))
    expect(files.length).toBeGreaterThan(500) // the scan really walked the code
    for (const file of files) {
      if (file.endsWith('read-names.ts')) continue
      for (const hit of literalReadNames(readFileSync(file, 'utf8'))) offenders.push(`${file}: ${hit}`)
    }
    expect(offenders, 'take the name from READ in packages/shared/src/health/read-names.ts').toEqual([])
  })

  it('every name is written once, and the older constants are the table\'s entries', () => {
    const values = Object.values(READ)
    expect(new Set(values).size).toBe(values.length)
    expect(SWITCH_DAY_READ).toBe(READ.switchDay)
    expect(TREADMILL_STEPS_READ).toBe(READ.treadmillSteps)
    for (const name of Object.values(STORED_ROW_READS).flat()) expect(values).toContain(name)
  })

  it('the names a phone looks up are exactly what shipped phones hold', () => {
    // The ten names any phone build in the field can match on, written out so a rename shows in a diff.
    expect([...PHONE_MATCHED_READS].sort()).toEqual([
      'activity', 'body fat', 'food', 'heart rate', 'meal estimates', 'movement', 'starting estimates',
      'weekly food', 'weight history', 'workouts',
    ])
    expect(READ.food).toBe('food'); expect(READ.weeklyFood).toBe('weekly food'); expect(READ.activity).toBe('activity')
    expect(READ.workouts).toBe('workouts'); expect(READ.heartRate).toBe('heart rate'); expect(READ.movement).toBe('movement')
    expect(READ.weightHistory).toBe('weight history'); expect(READ.bodyFat).toBe('body fat')
    expect(READ.mealEstimates).toBe('meal estimates'); expect(READ.startingEstimates).toBe('starting estimates')
  })

  it("the phone's own tables hold only names from the table", () => {
    const held = readFileSync('mobile/src/features/health/data/held-body.ts', 'utf8')
    const body = held.slice(held.indexOf('READ_FIGURES'), held.indexOf('};', held.indexOf('READ_FIGURES')))
    const keys = [...body.matchAll(/^\s{2}(?:'([^']+)'|(\w+)):\s*\{/gm)].map(m => m[1] ?? m[2])
    expect(keys.length).toBeGreaterThanOrEqual(9)
    for (const key of keys) expect(PHONE_MATCHED_READS, `the phone looks up "${key}"`).toContain(key)
    const asked = new Set<string>()
    for (const file of sources('mobile/src')) {
      for (const m of readFileSync(file, 'utf8').matchAll(/isMarkedFor\([^,()]+,\s*'([^']+)'\)/g)) asked.add(m[1])
    }
    expect([...asked].length).toBeGreaterThanOrEqual(1)
    for (const name of asked) expect(PHONE_MATCHED_READS, `the phone asks isMarkedFor(…, "${name}")`).toContain(name)
  })
})
