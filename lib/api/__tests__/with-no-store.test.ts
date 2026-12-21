import { describe, it, expect, vi } from 'vitest'
import { NextResponse } from 'next/server'
import { withNoStore } from '../no-store'
import { withFaultAnswers } from '../fault-answers'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

describe('withNoStore', () => {
  it('puts private, no-store on every answer the handler returns', async () => {
    for (const status of [200, 400, 401, 429, 500]) {
      const res = await withNoStore(async () => NextResponse.json({}, { status }))()
      expect(res.status).toBe(status)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
  })
  it('keeps a Cache-Control the answer already names', async () => {
    const res = await withNoStore(() => new Response('x', { headers: { 'Cache-Control': 'no-store' } }))()
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })
  it('copes with a response whose headers are frozen', async () => {
    const res = await withNoStore(() => Response.redirect('https://example.com/', 302))()
    expect(res.status).toBe(302)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
  it('passes the handler its arguments', async () => {
    const res = await withNoStore(async (n: number) => NextResponse.json({ n }))(7)
    expect(await res.json()).toEqual({ n: 7 })
  })
  it('puts the header on the answer to a fault thrown inside a wrapped GET', async () => {
    const GET = withNoStore(
      withFaultAnswers('/api/example', async () => {
        throw new Error('boom')
      }),
    )
    const res = await GET()
    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
})
