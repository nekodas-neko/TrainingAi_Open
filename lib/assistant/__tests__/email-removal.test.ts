import { describe, it, expect } from 'vitest'
import { shapeAnswer } from '../tool'

const shaped = (note: string) => shapeAnswer({ data: { note }, rows: 1 }, 'Australia/Brisbane').note

describe('email addresses in an assistant answer', () => {
  it('removes them', () => {
    expect(shaped('ask made.up+x@mail.example.com, then b@example.org.')).toBe('ask [email removed], then [email removed].')
    expect(shaped('@ 80 kg')).toBe('@ 80 kg')
  })

  it.each([
    ['no @', 'a'.repeat(100_000)],
    ['one @ near the end', `${'a'.repeat(100_000)}@b`],
    ['one @ near the start', `a@${'b.'.repeat(50_000)}1`],
    ['many @', 'a@'.repeat(50_000)],
  ])('finishes quickly on a 100k-character string with %s', (_, text) => {
    const started = performance.now()
    shaped(text)
    expect(performance.now() - started).toBeLessThan(250)
  })
})
