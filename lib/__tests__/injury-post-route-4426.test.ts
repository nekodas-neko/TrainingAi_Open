/**
 * #4426: `POST /api/injuries` hands the area to the one repository call that applies the Coach's rule for an
 * area that already has an active injury, and answers 201 for a new row and 200 for an updated one. The rule
 * itself runs against Postgres in `lib/data/postgres/__tests__/injury-area-one-rule-4426.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const logActiveInjury = vi.fn()
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-1', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({ logActiveInjury })
  return { getRepository: repo, getRepositoryAsync: repo }
})
import { POST } from '@/app/api/injuries/route'

const post = (body: unknown) =>
  POST(new Request('http://localhost/api/injuries', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }) as never)
const row = { id: 'inj-1', muscleName: 'Upper back', severity: 'mild', notes: null, startedDate: '2026-11-01', resolvedDate: null }

beforeEach(() => { logActiveInjury.mockReset() })

describe('POST /api/injuries', () => {
  it('answers 201 with the row for a new injury', async () => {
    logActiveInjury.mockResolvedValue({ injury: row, created: true })
    const res = await post({ muscleName: 'Upper back', severity: 'mild' })
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ id: 'inj-1' })
  })

  it('answers 200 with the existing row when the area already has an active injury', async () => {
    logActiveInjury.mockResolvedValue({ injury: row, created: false })
    const res = await post({ muscleName: ' upper  BACK ', severity: 'severe' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ id: 'inj-1' })
    expect(logActiveInjury.mock.calls[0][1]).toMatchObject({ muscleName: ' upper  BACK ', severity: 'severe', notes: undefined })
  })

  it('a note that was not given (absent, null, empty, whitespace) is passed as no note; a real one is trimmed', async () => {
    logActiveInjury.mockResolvedValue({ injury: row, created: true })
    for (const notes of [undefined, null, '', '  ']) await post({ muscleName: 'Calf', severity: 'mild', ...(notes === undefined ? {} : { notes }) })
    await post({ muscleName: 'Calf', severity: 'mild', notes: ' tight ' })
    for (let i = 0; i < 4; i++) expect(logActiveInjury.mock.calls[i][1].notes).toBeUndefined()
    expect(logActiveInjury.mock.calls[4][1].notes).toBe('tight')
  })

  it('answers a lock timeout as busy, with the driver error wrapped as it is in production', async () => {
    logActiveInjury.mockRejectedValue(Object.assign(new Error('Failed query'), { cause: Object.assign(new Error('lock'), { code: '55P03' }) }))
    const res = await post({ muscleName: 'Calf', severity: 'mild' })
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ busy: true })
  })
})
