import { describe, it, expect } from 'vitest'
import { sleepAndRecoveryTool } from '../tools/sleep-and-recovery'

describe('tool descriptions', () => {
  it('say which day a night is dated by', () => {
    expect(sleepAndRecoveryTool.description).toContain("A night's date is the day of waking.")
  })
})
