// #4495. A series name or title that names a subject the chart does not hold is refused even when it also
// names the one it does; a period word that qualifies "goal" or "target" is not a claim about the rows.
// The checker is pure code: no model call is made. Made-up names and numbers.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const result = (tool: string, value: unknown) => ({ type: 'tool-result' as const, toolCallId: `c-${tool}`, toolName: tool, output: { type: 'json', value } as ToolResultPart['output'] })
const turn = (tool: string, value: unknown): ModelMessage[] => [{ role: 'user', content: 'chart it' }, { role: 'tool', content: [result(tool, value)] }]
const chart = (labels: string[], series: Array<[string, number[]]>, title?: string) =>
  ({ kind: 'chart' as const, chartType: 'line' as const, labels, ...(title ? { title } : {}), datasets: series.map(([label, data]) => ({ label, data })) })

const WEEKS = ['2026-11-02', '2026-11-09', '2026-11-16']

/** Weekly volume rows for each named muscle; the first is charted. */
const muscleRows = (names: string[]) => {
  const rows = WEEKS.flatMap((date, i) => names.map((muscleName, j) => ({ date, muscleName, partial: false, daysWithData: 1, totalVolumeKg: 4100 + j * 1100 + i * 130 })))
  return { value: { metric: 'training_volume', unit: 'kg', bucket: 'week', rows }, data: (j: number) => WEEKS.map((_, i) => 4100 + j * 1100 + i * 130) }
}
const liftRows = (names: string[]) => {
  const rows = WEEKS.flatMap((date, i) => names.map((exerciseName, j) => ({ date, exerciseName, partial: false, daysWithData: 1, estimated1RmKg: 80 + j * 25 + i * 2.5 })))
  return { value: { metric: 'estimated_1rm', unit: 'kg', bucket: 'week', rows }, data: (j: number) => WEEKS.map((_, i) => 80 + j * 25 + i * 2.5) }
}

type Case = [string, boolean]
const run = (src: { value: unknown; data: (j: number) => number[] }, name: string, asTitle: boolean) => {
  const base = chart(WEEKS, [[asTitle ? 'Volume' : name, src.data(0)]], asTitle ? name : undefined)
  return checkChart(base, turn('getTrendSeries', src.value))
}

describe('a muscle name or title that names a muscle the chart does not hold', () => {
  const MUSCLES = ['chest', 'back', 'lower back', 'hip flexors', 'quads']
  const src = muscleRows(MUSCLES)
  const CASES: Case[] = [
    ['Chest volume', true], ['Chest', true], ['Chest sets', true], ['Volume', true], ['This week', true], ['Weekly volume', true],
    ['Chest and back volume', false], ['Chest & back', false], ['Chest vs back', false], ['Chest against back', false],
    ['Chest, back and quads', false], ['Chest, back', false], ['Back and chest volume', false], ['Chest versus lower back', false],
    ['Chest and hip flexors', false], ['Hip flexors and chest', false], ['Chest volume vs quads volume', false],
    ['Chests and backs', false], ['Chest/back volume', false], ['Back volume', false], ['Lower back volume', false],
    ['Quads', false], ['Chest or back', false],
  ]
  for (const [name, ok] of CASES) {
    it(`name "${name}" over chest rows is ${ok ? 'accepted' : 'refused'}`, () => {
      expect(run(src, name, false).ok).toBe(ok)
    })
    it(`title "${name}" over chest rows is ${ok ? 'accepted' : 'refused'}`, () => {
      expect(run(src, name, true).ok).toBe(ok)
    })
  }

  it('a two-word muscle charted alone is named by its own name, and "back" inside it is not a second subject', () => {
    const lower = (j: number) => WEEKS.map((_, i) => 4100 + j * 1100 + i * 130)
    const c = (name: string) => checkChart(chart(WEEKS, [[name, lower(2)]]), turn('getTrendSeries', src.value))
    expect(c('Lower back volume').ok).toBe(true)
    expect(c('Lower back').ok).toBe(true)
    expect(c('Lower back and back').ok).toBe(false)
    expect(c('Lower back vs chest').ok).toBe(false)
    const flex = checkChart(chart(WEEKS, [['Hip flexors volume', lower(3)]]), turn('getTrendSeries', src.value))
    expect(flex.ok).toBe(true)
  })

  it('the refusal says which named muscle is not in the chart', () => {
    const v = run(src, 'Chest and back volume', false)
    expect(v.ok).toBe(false)
    expect(!v.ok && v.message).toMatch(/names back, but these values are/)
    const t = run(src, 'Chest against back', true)
    expect(!t.ok && t.message).toMatch(/title "Chest against back" names back/)
  })
})

describe('another muscle is a claim only when the name puts it beside the charted one', () => {
  const src = muscleRows(['chest', 'back', 'lower back', 'hip flexors', 'quads', 'core', 'arms'])
  // Each of these was accepted before #4495 and names one thing: the other muscle's word is ordinary
  // prose, or the name takes that muscle out.
  const ONE_THING = [
    'Chest volume is back up', 'Chest: back on track', 'Chest volume back to baseline', 'Back-to-back weeks of chest volume',
    'Chest volume, back from injury', 'Chest volume since coming back', 'Chest (back excluded)', 'Chest (back day excluded)',
    'Chest, back excluded', 'Chest (excl. back)', 'Chest no back', 'Chest and no back', 'Chest minus back', 'Chest ex back',
    'Chest only (no back)', 'Chest volume (not including back)', 'Chest volume, leaving out back', 'Chest — back day not included',
    'Chest, not back', 'Chest without back', 'Chest rather than back', 'Chest (arms excluded)', 'Chest without back or quads',
    'Chest and back excluded',
  ]
  // Each of these puts a second muscle beside chest.
  const TWO_THINGS = [
    'Chest and back', 'Chest & back', 'Chest + back', 'Chest vs. back', 'Chest v back', 'Chest versus back', 'Chest or back',
    'Chest/back', 'Chest, back', 'Chest - back', 'Chest – back', 'Chest — back', 'Chest: back', 'Chest | back', 'Chest; back',
    'chest AND BACK', 'Chest\tand\nback', 'Chest and backs', 'Chest and core', 'Chest volume vs back volume', 'Chest sets and back sets',
    'Chest compared with back', 'Chest as well as quads', 'Back, chest', 'Back vs chest volume', 'Chest back volume', 'Chest (back)',
    'Chest and back on track',
  ]
  for (const name of ONE_THING) {
    it(`"${name}" over chest rows is accepted`, () => {
      expect(run(src, name, false).ok, 'as a series name').toBe(true)
      expect(run(src, name, true).ok, 'as a title').toBe(true)
    })
  }
  for (const name of TWO_THINGS) {
    it(`"${name}" over chest rows is refused`, () => {
      expect(run(src, name, false).ok, 'as a series name').toBe(false)
      expect(run(src, name, true).ok, 'as a title').toBe(false)
    })
  }

  // Round two of the review: prose after a comma, a muscle's word in an ordinary phrase, and a subject
  // taken out in other words or as one of a list. All accepted before #4495.
  const STILL_ONE_THING = [
    'Chest volume, the back squat week', 'Chest, the back story', 'Chest volume, my back injury', 'Chest volume: the back half of 2026',
    'Chest volume, the back half of the block', 'Chest volume: the arms race continues', 'Chest volume, the core of the plan',
    'Chest volume the core idea', 'Chest volume, an arms-length view', 'Chest core lifts', 'Chest, core lifts only', 'Chest arms race',
    'Chest: an arms race', 'Chest volume, back day skipped', 'Chest volume, back day moved', 'Chest volume — back day swapped for rest',
    'Chest volume, arms day off', 'Chest volume (quads day skipped)', 'Chest volume (quads day off)', 'Chest sets; core day skipped',
    'Chest volume (back and arms excluded)', 'Chest, back and arms excluded', 'Chest volume, arms and core not included',
    'Chest volume, back and arms days moved to Friday', 'Chest (back, arms and core excluded)', 'Chest volume with back pain',
    'Chest volume, back-to-back weeks', 'Coming back, chest volume', 'Chest — back to normal after deload', 'Chest: back injury',
    'Chest (back deload)', 'Chest volume up to back-off week', 'Chest and back day skipped',
  ]
  const STILL_TWO_THINGS = [
    'Chest vs the back', 'Chest & the back', 'Chest with back', 'Chest, with back', 'Chest (with back)', 'Back with chest',
    'Chest then back', 'Chest to back ratio', 'Chest more than back', 'Chest less than back', 'Chest relative to back',
    'Chest x back', 'Chest × back', "Chest and 'back'", 'Chest and back, arms excluded', 'Chest back quads', 'Back chest volume',
    'Volume: back, chest', 'Chest, back - on track', 'Chest - back - quads', 'Back - chest', 'Chest & back day: chest volume',
  ]
  for (const name of STILL_ONE_THING) {
    it(`"${name}" over chest rows is accepted`, () => {
      expect(run(src, name, false).ok, 'as a series name').toBe(true)
      expect(run(src, name, true).ok, 'as a title').toBe(true)
    })
  }
  for (const name of STILL_TWO_THINGS) {
    it(`"${name}" over chest rows is refused`, () => {
      expect(run(src, name, false).ok, 'as a series name').toBe(false)
      expect(run(src, name, true).ok, 'as a title').toBe(false)
    })
  }

  it('a name that names nothing charted lists every other muscle it names, in reading order', () => {
    const v = run(src, 'Back and quads', true)
    expect(!v.ok && v.message).toMatch(/title "Back and quads" names back and quads, but/)
  })

  it('a name that names only another muscle is refused however it is worded, as before', () => {
    for (const name of ['Back', 'Not back', 'Back on track', 'Back excluded', 'No back', 'Backs']) {
      expect(run(src, name, false).ok, name).toBe(false)
      expect(run(src, name, true).ok, name).toBe(false)
    }
  })

  it('the refusal lists every muscle put beside the charted one, so one retitle is enough', () => {
    const v = run(src, 'Chest, back and quads', true)
    expect(!v.ok && v.message).toMatch(/title "Chest, back and quads" names back and quads, but these values are/)
    const w = run(src, 'Chest vs back vs quads vs core', false)
    expect(!w.ok && w.message).toMatch(/names back, quads and core, but/)
    const once = run(src, 'Chest and back, back again', true)
    expect(!once.ok && once.message).toMatch(/names back, but/)
  })

  it('a very long name is judged quickly', () => {
    const started = performance.now()
    for (const name of ['x'.repeat(10000), 'Chest '.repeat(2000), `${'not '.repeat(3000)}back`, `Chest ${'and back '.repeat(1200)}`]) run(src, name, true)
    expect(performance.now() - started).toBeLessThan(5000)
  })
})

describe('a lift beside the charted lift, and a lift ruled out', () => {
  const src = liftRows(['Barbell Bench Press', 'Leg Press', 'Overhead Press', 'Incline Bench Press', 'Barbell Row', 'Dips'])
  const ACCEPTED = [
    'Bench press, not overhead press', 'Bench press (leg day excluded)', 'Bench press without overhead press', 'Bench progress',
    'Bench press: three weeks in a row', 'Bench press after a dip', 'Bench press (leg press excluded)', 'Three weeks in a row',
  ]
  const REFUSED = ['Bench vs overhead press', 'Bench and leg press', 'Bench press / leg press', 'Bench presses and leg presses', 'Bench press + barbell row', 'Bench press and dips']
  for (const name of ACCEPTED) {
    it(`"${name}" over bench rows is accepted`, () => {
      expect(run(src, name, false).ok, 'as a series name').toBe(true)
      expect(run(src, name, true).ok, 'as a title').toBe(true)
    })
  }
  for (const name of REFUSED) {
    it(`"${name}" over bench rows is refused`, () => {
      expect(run(src, name, false).ok, 'as a series name').toBe(false)
      expect(run(src, name, true).ok, 'as a title').toBe(false)
    })
  }
})

describe('an exercise name or title that names a lift the chart does not hold', () => {
  const src = liftRows(['Barbell Bench Press', 'Leg Press', 'Overhead Press', 'Incline Bench Press'])
  const CASES: Case[] = [
    ['Bench press estimated 1RM', true], ['Barbell Bench Press', true], ['Bench', true], ['Estimated 1RM', true],
    ['Bench press and leg press', false], ['Bench press vs overhead press', false], ['Bench press against leg press', false],
    ['Bench press & overhead press', false], ['Bench press, leg press', false], ['Leg press and bench press', false],
    ['Overhead press', false], ['Leg press', false],
  ]
  for (const [name, ok] of CASES) {
    it(`name "${name}" over bench rows is ${ok ? 'accepted' : 'refused'}`, () => {
      expect(run(src, name, false).ok).toBe(ok)
    })
    it(`title "${name}" over bench rows is ${ok ? 'accepted' : 'refused'}`, () => {
      expect(run(src, name, true).ok).toBe(ok)
    })
  }
})

describe('a period word on a goal or target is not a claim about the rows', () => {
  const steps = { metric: 'steps', unit: 'steps', bucket: 'day', rows: Array.from({ length: 7 }, (_, i) => ({ date: shiftDateStr('2026-11-02', i), partial: false, daysWithData: 1, totalSteps: 5200 + i * 310 })) }
  const labels = steps.rows.map(r => r.date)
  const data = steps.rows.map(r => r.totalSteps)
  const asTitle = (title: string) => checkChart(chart(labels, [['Steps', data]], title), turn('getTrendSeries', steps)).ok
  const asName = (name: string) => checkChart(chart(labels, [[name, data]]), turn('getTrendSeries', steps)).ok

  it('accepts the three goal titles over daily rows', () => {
    for (const t of ['Weekly goal: steps', 'Steps against the weekly goal', 'Steps toward weekly goal']) expect(asTitle(t), t).toBe(true)
  })
  it('accepts a period word on a target, and on a goal in a series name', () => {
    for (const t of ['Weekly target: steps', 'Steps against the weekly target', 'Steps toward the monthly goal']) expect(asTitle(t), t).toBe(true)
    expect(asName('Steps toward weekly goal')).toBe(true)
  })
  it('still refuses a period word that qualifies the rows', () => {
    for (const t of ['Weekly steps', 'Weekly steps toward goal', 'Steps this week, weekly', 'Weekly goal steps, weekly']) expect(asTitle(t), t).toBe(false)
    expect(asName('Weekly steps')).toBe(false)
  })
  it('a monthly goal over weekly rows passes, a monthly total over weekly rows does not', () => {
    const w = { ...steps, bucket: 'week', rows: ['2026-11-02', '2026-11-09', '2026-11-16'].map((date, i) => ({ date, partial: false, daysWithData: 7, totalSteps: 36000 + i * 900 })) }
    const l = w.rows.map(r => r.date), d = w.rows.map(r => r.totalSteps)
    expect(checkChart(chart(l, [['Steps', d]], 'Steps toward the monthly goal'), turn('getTrendSeries', w)).ok).toBe(true)
    expect(checkChart(chart(l, [['Steps', d]], 'Monthly steps'), turn('getTrendSeries', w)).ok).toBe(false)
  })
})
