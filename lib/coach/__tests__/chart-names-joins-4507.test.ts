// #4507 item 2. Wordings that put a second muscle beside the charted one without "and": "by", "before",
// "after", "over", "plus a bit of", and a taken-out list that is cut by a semicolon, a metric word and a comma,
// or by another muscle. Ordinary prose that uses the same words stays accepted. Pure code: no model call.
import { describe, it, expect } from 'vitest'
import type { ModelMessage, ToolResultPart } from 'ai'
import { checkChart } from '../chart-check'

const WEEKS = ['2026-11-02', '2026-11-09', '2026-11-16']
const read = (names: string[]): ModelMessage[] => [
  { role: 'user', content: 'chart it' },
  { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'getTrendSeries', output: { type: 'json', value: { metric: 'training_volume', unit: 'kg', bucket: 'week', rows: WEEKS.flatMap((date, i) => names.map((muscleName, j) => ({ date, muscleName, partial: false, daysWithData: 1, totalVolumeKg: 4100 + j * 1100 + i * 130 }))) } } as ToolResultPart['output'] }] },
]
const data = WEEKS.map((_, i) => 4100 + i * 130)
const run = (names: string[], name: string, asTitle: boolean) =>
  checkChart({ kind: 'chart', chartType: 'line', labels: WEEKS, ...(asTitle ? { title: name } : {}), datasets: [{ label: asTitle ? 'Volume' : name, data }] }, read(names)).ok
const ALL = ['chest', 'back', 'quads', 'arms', 'core']

describe('a second muscle put beside the charted one in other words', () => {
  const REFUSED = [
    'Chest by back', 'Chest before back', 'Chest after back', 'Chest over back', 'Chest plus a bit of back', 'Chest plus some back',
    'Chest and, separately, back', 'Chest, back; quads excluded', 'Chest, back volume, quads excluded', 'Chest, quads excluded, back',
    'Chest (quads excluded), back', 'Chest, back excluded, arms and core', 'Chest volume before back', 'Back after chest',
  ]
  for (const name of REFUSED) {
    it(`"${name}" over chest rows is refused`, () => {
      expect(run(ALL, name, true), 'as a title').toBe(false)
      expect(run(ALL, name, false), 'as a series name').toBe(false)
    })
  }
})

// From the review: "by", "before", "after" and "over" join two names only when the second is bare. After a
// comma, colon, dash or bracket, or with a metric word after the second name, they are ordinary prose.
describe('by, before, after and over beside a second muscle that is not bare', () => {
  const PROSE = [
    'Chest - back after injury', 'Chest volume, back after injury', 'Chest volume: back before the trip', 'Chest volume (back after the deload)',
    'Chest, back after the deload', 'Chest volume — arms before the trip', 'Chest: core over the block', 'Chest volume, quads by week',
    'Chest volume after core work', 'Chest volume before arms training', 'Chest volume after back sets', 'Chest volume over core strength',
    'Chest volume by quads volume', 'Chest volume after arms and shoulders day', 'Chest volume after back day', 'Chest sets before back day',
  ]
  for (const name of PROSE) {
    it(`"${name}" over chest rows is accepted`, () => {
      expect(run(ALL, name, true), 'as a title').toBe(true)
      expect(run(ALL, name, false), 'as a series name').toBe(true)
    })
  }
  const TWO = ['Chest after back', 'Chest volume after back', 'Chest before back, quads', 'Back before chest', 'Chest over back, arms']
  for (const name of TWO) {
    it(`"${name}" over chest rows is refused`, () => {
      expect(run(ALL, name, true), 'as a title').toBe(false)
      expect(run(ALL, name, false), 'as a series name').toBe(false)
    })
  }
})

describe('"-off" and "-to-back" make one word only with the back', () => {
  for (const name of ['Chest and back-off week', 'Chest vs back-off', 'Chest and back-to-back weeks', 'Chest volume plus back-off sets']) {
    it(`"${name}" over chest rows is accepted`, () => {
      expect(run(ALL, name, true), 'as a title').toBe(true)
    })
  }
  for (const name of ['Chest vs quads-off', 'Chest and arms-off week', 'Chest and core-to-back', 'Chest and core-off']) {
    it(`"${name}" over chest rows is refused`, () => {
      expect(run(ALL, name, true), 'as a title').toBe(false)
    })
  }
})

describe('a taken-out list still takes out every name in it', () => {
  const ACCEPTED = [
    'Chest, back and arms excluded', 'Chest (back & arms excluded)', 'Chest (back, arms and core excluded)', 'Chest, back volume and arms volume excluded',
    'Chest volume (back or arms excluded)', 'Chest, back excluded', 'Chest, back excluded, quads excluded', 'Chest volume, back day skipped, arms day moved',
    'Chest volume, quads excluded, back from injury',
  ]
  for (const name of ACCEPTED) {
    it(`"${name}" over chest rows is accepted`, () => {
      expect(run(ALL, name, true), 'as a title').toBe(true)
      expect(run(ALL, name, false), 'as a series name').toBe(true)
    })
  }
})

describe('ordinary prose that uses by, before, after, over or plus', () => {
  const PROSE = [
    'Chest volume by week',
    'Chest sets by week',
    'Chest by week',
    'Chest volume, week by week',
    'Chest volume before the deload',
    'Chest volume after the deload',
    'Chest volume after back surgery',
    'Chest volume before back pain',
    'Chest volume over back-to-back weeks',
    'Chest volume over the back half',
    'Chest sets over the last block',
    'Chest volume over time',
    'Chest over time',
    'Chest volume over 3 weeks',
    'Chest before and after the deload',
    'Chest volume before my back injury',
    'Chest volume after coming back',
    'Chest volume after a back tweak',
    'Chest volume plus warm-ups',
    'Chest volume plus extra sets',
    'Chest plus warm-up sets',
    'Chest volume plus the back-off set',
    'Chest volume plus back-off sets',
    'Chest volume plus a deload week',
    'Chest volume by session',
    'Chest volume by training block',
    'Chest volume by phase',
    'Chest volume, before the back-to-back weeks',
    'Chest volume over a long arms-length view',
    'Chest volume after the core block',
    'Chest volume before the core block',
    'Chest volume over the core of the plan',
    'Chest volume after the arms day moved',
    'Chest over the back squat week',
    'Chest volume after back day',
    'Chest volume before back day',
    'Chest volume over back day skipped',
    'Chest volume by the book',
    'Chest volume after the quads injury',
    'Chest progress over the block',
    'Chest growth over weeks',
    'Chest rebuilt after the break',
    'Chest sets before the next deload',
    'Chest sets after the last deload',
    'Chest by week, back excluded',
    'Chest volume plus back excluded',
    'Chest sets after a back-off week',
    'Chest volume before back-off',
    'Chest volume over back-off weeks',
    'Chest volume (by week)',
    'Chest volume by week (back excluded)',
    'Chest volume after quads day moved',
    'Chest volume before the back half of the block',
    'Chest volume after coming back from injury',
    'Chest volume over coming back from a break',
    'Chest: volume by week',
    'Chest volume by week, the back half',
    'Chest volume after the back squat',
    'Chest volume before the arms race',
    'Chest volume over my back injury',
    'Chest volume after my back injury',
    'Chest volume by back-to-back week'
  ]
  for (const name of PROSE) {
    it(`"${name}" over chest rows is accepted`, () => {
      expect(run(ALL, name, true), 'as a title').toBe(true)
      expect(run(ALL, name, false), 'as a series name').toBe(true)
    })
  }
  it('is more than sixty titles', () => expect(PROSE.length).toBeGreaterThanOrEqual(60))
})

describe('what is still left alone, because only this turn\'s reads are known', () => {
  it('a muscle no result of this turn holds is not checked', () => {
    expect(run(['chest'], 'Chest and back', true)).toBe(true)
    expect(run(['chest', 'back'], 'Chest, shoulders and back', true), 'an unknown word inside a list breaks the chain').toBe(true)
    expect(run(['chest', 'quads'], 'Chest, shoulders and back', true)).toBe(true)
  })
})
