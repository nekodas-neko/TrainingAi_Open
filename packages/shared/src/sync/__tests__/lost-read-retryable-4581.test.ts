// #4581: a write refused because a read it is built on was lost is held (retryable) only when the lost
// read's CAUSE passes. A read that fails the same way every time is counted and set aside like every other
// error that keeps failing, so the bound the retryable classifier promises ("never an unbounded loop") holds.
import { describe, it, expect } from 'vitest'
import { LostReadError, isLostReadError } from '../../errors'
import { isRetryableWriteError } from '../retryable-error'

const transient = () => new Error('connection terminated unexpectedly')
const deterministic = () => Object.assign(new Error('column "x" does not exist'), { code: '42703' })

describe('a lost read is classed by its cause', () => {
  it('held when the cause is a dropped connection, a timeout or a shutdown', () => {
    expect(isRetryableWriteError(new LostReadError('The session phase', transient()))).toBe(true)
    expect(isRetryableWriteError(new LostReadError('The session phase', Object.assign(new Error('x'), { code: '57014' })))).toBe(true)
    // Drizzle wraps the driver error one level down, as `cause` of `cause`.
    const wrapped = Object.assign(new Error('Failed query: select 1'), { cause: Object.assign(new Error('admin'), { code: '57P01' }) })
    expect(isRetryableWriteError(new LostReadError('The session phase', wrapped))).toBe(true)
  })

  it('not held when the cause fails the same way every time, or there is none', () => {
    expect(isRetryableWriteError(new LostReadError('The session phase', deterministic()))).toBe(false)
    expect(isRetryableWriteError(new LostReadError('The session phase'))).toBe(false)
    expect(isRetryableWriteError(new LostReadError('The session phase', new TypeError('x is not a function')))).toBe(false)
  })

  it('a second copy of the class (another bundle) is still recognised, by its marker, and classed by its cause', () => {
    class Copy extends Error { readonly __lostRead = 'trainingai/lost-read'; constructor(m: string, o?: { cause?: unknown }) { super(m, o) } }
    expect(isLostReadError(new Copy('x'))).toBe(true)
    expect(isLostReadError({ __lostRead: 'trainingai/lost-read' })).toBe(true)
    expect(isLostReadError(new Error('x'))).toBe(false)
    expect(isLostReadError({ __lostRead: 'something else' })).toBe(false)
    expect(isRetryableWriteError(new Copy('x', { cause: transient() }))).toBe(true)
    expect(isRetryableWriteError(new Copy('x', { cause: deterministic() }))).toBe(false)
  })
})
