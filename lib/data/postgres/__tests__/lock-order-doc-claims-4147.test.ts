// #4147 review: a claim in docs/lift-write-lock-order.md that was reproduced false stays out of it. The marker compares
// `updated_at`, which is the transaction's start time, so two overlapping finishes of one session type can leave one unseen
// by the marker; the slot then ends `consumed` only when the plan's store lands before that finish's spend.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const doc = readFileSync(join(__dirname, '..', '..', '..', '..', 'docs', 'lift-write-lock-order.md'), 'utf8')
const section = doc.slice(doc.indexOf('**What the marker can miss.**'), doc.indexOf('**Dev snapshot restore.**')).replace(/\s+/g, ' ')

describe('the lock-order doc on what the finish marker can miss', () => {
  it('says the slot ends consumed only when the store lands before the finish\'s spend', () => {
    expect(section.length).toBeGreaterThan(100)
    expect(section).toMatch(/only when the store lands before the finish's spend/)
  })
  it('names the two overlapping finishes of one session type, and drops the claim that every ordering ends consumed', () => {
    expect(section).toMatch(/two overlapping finishes/i)
    expect(section).not.toMatch(/four orderings checked, all end/)
  })
})
