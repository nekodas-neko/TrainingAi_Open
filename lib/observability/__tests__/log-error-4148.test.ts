import { describe, it, expect, vi, afterEach } from 'vitest'
import { logError, logWarn, describeCaughtError } from '../log-error'

// Made-up values only. Shapes follow pinned drizzle-orm/errors.js (`Failed query: …\nparams: …`) and
// node-postgres' DatabaseError fields.
const PARAMS = ['Grandma-secret-pancakes', '8472.5', 'hash$2b$12$notarealhashnotarealhash']

function drizzleError() {
  const pg = Object.assign(new Error('duplicate key value violates unique constraint "food_items_user_name_key"'), {
    code: '23505',
    severity: 'ERROR',
    constraint: 'food_items_user_name_key',
    table: 'food_items',
    detail: 'Key (user_id, name)=(7c1d, Grandma-secret-pancakes) already exists.',
  })
  const message = `Failed query: insert into "food_items" ("user_id", "name", "kcal") values ($1, $2, $3)\nparams: ${PARAMS.join(',')}`
  const err = new Error(message, { cause: pg })
  ;(err as unknown as { query: string }).query = 'insert into "food_items" ("user_id", "name", "kcal") values ($1, $2, $3)'
  ;(err as unknown as { params: string[] }).params = PARAMS
  return err
}

afterEach(() => vi.restoreAllMocks())

describe('logError / logWarn (#4148)', () => {
  it('prints no bound parameter or echoed value, and keeps the SQL shape, pg code and constraint', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    logError('[foods] save failed:', drizzleError())
    expect(spy).toHaveBeenCalledTimes(1)
    const printed = spy.mock.calls[0].map(a => String(a)).join(' ')
    for (const v of ['Grandma-secret-pancakes', '8472.5', 'notarealhash', '7c1d']) expect(printed, v).not.toContain(v)
    expect(printed).toContain('[foods] save failed:')
    expect(printed).toContain('insert into "food_items" ("user_id", "name", "kcal") values ($1, $2, $3)')
    expect(printed).toContain('23505')
    expect(printed).toContain('food_items_user_name_key')
    expect(printed).toContain('Key (user_id, name)=(…) already exists.')
    expect(printed).toContain('at ') // the stack frames stay
  })

  it('never passes the error object itself to console', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    logWarn('[x]', drizzleError())
    for (const arg of spy.mock.calls[0]) expect(typeof arg).toBe('string')
  })

  it('handles a thrown string, null and an error whose getters throw', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const hostile = Object.defineProperty(new Error('boom'), 'cause', { get() { throw new Error('nope') } })
    expect(() => { logError('a', 'plain'); logError('b', null); logError('c', hostile) }).not.toThrow()
    expect(spy).toHaveBeenCalledTimes(3)
  })

  it('a stack that quotes the parameters is scrubbed too', () => {
    const e = drizzleError()
    expect(e.stack).toContain('Grandma-secret-pancakes')
    expect(describeCaughtError(e)).not.toContain('Grandma-secret-pancakes')
  })

  it('prints the message and code of a thrown non-Error object, scrubbed, never [object Object]', () => {
    const text = describeCaughtError({ message: `Failed query: select 1\nparams: ${PARAMS[0]}`, code: 'E_BAD', extra: PARAMS[2] })
    expect(text).not.toContain('[object Object]')
    expect(text).toContain('E_BAD')
    expect(text).toContain('Failed query: select 1')
    for (const v of PARAMS) expect(text).not.toContain(v)
    expect(describeCaughtError({ message: 'plain note' })).toContain('plain note')
  })

  it('prints an AggregateError as a count and its first error, scrubbed', () => {
    const agg = new AggregateError([drizzleError(), new Error('second one')], 'all failed')
    const text = describeCaughtError(agg)
    expect(text).toContain('all failed')
    expect(text).toMatch(/2 errors/)
    expect(text).toContain('Failed query: insert into "food_items"')
    expect(text).toContain('23505')
    expect(text).not.toContain('second one')
    for (const v of PARAMS) expect(text).not.toContain(v)
  })
})
