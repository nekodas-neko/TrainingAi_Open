import { describe, it, expect } from 'vitest'
import { resolveActiveProgram } from '../active-program'
import { assembleLocalActiveProgram } from '@/lib/local-store/program-assembler'

const p = (id: string, isActive: boolean, createdAt: string | null = null, deletedAt: string | null = null) =>
  ({ id, isActive, createdAt, deletedAt })

describe('resolveActiveProgram (#5194)', () => {
  it('takes the switched-on program, else the oldest not deleted', () => {
    const rows = [p('newest', false, '2026-03-01'), p('on', true, '2026-02-01'), p('old', false, '2026-01-01')]
    expect(resolveActiveProgram(rows)?.id).toBe('on')
    expect(resolveActiveProgram(rows.filter(r => r.id !== 'on'))?.id).toBe('old')
    expect(resolveActiveProgram([p('on', true, '2026-01-01', '2026-04-01'), p('new', false, '2026-03-01')])?.id).toBe('new')
    expect(resolveActiveProgram([])).toBeNull()
  })

  it('breaks a tie by id, and without dates keeps the order it was given', () => {
    expect(resolveActiveProgram([p('b', false, '2026-01-01'), p('a', false, '2026-01-01')])?.id).toBe('a')
    expect(resolveActiveProgram([p('b', false), p('a', false)])?.id).toBe('b')
  })

  it('seeds the offline workout screen with the same program, whatever order the rows come in', () => {
    const local = (id: string, createdAt: string) => ({ ...p(id, false, createdAt), name: id, phaseMode: 'manual' })
    const seed = assembleLocalActiveProgram({
      programs: [local('newer', '2026-02-01'), local('older', '2026-01-01')] as never,
      sessions: [], exercises: [], styles: [], styleSets: [],
    })
    expect(seed?.id).toBe('older')
  })
})
