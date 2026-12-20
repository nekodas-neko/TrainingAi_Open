/**
 * #4932: a GET route must send `private, no-store` on every answer, the 401, 429 and 400 included.
 * One fixture route fails the rule, one passes, and the walker is pointed at a temp tree so the real
 * routes are not touched.
 */
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { unprotectedGetAnswers } = require('../check-api-no-store.js') as {
  unprotectedGetAnswers: (src: string) => number[] | null
}

const script = path.join(__dirname, '..', 'check-api-no-store.js')

const runOver = (routes: Record<string, string>): { code: number; out: string } => {
  const dir = mkdtempSync(path.join(tmpdir(), 'no-store-'))
  try {
    for (const [rel, src] of Object.entries(routes)) {
      mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true })
      writeFileSync(path.join(dir, rel), src)
    }
    const out = execFileSync('node', [script], {
      encoding: 'utf8', stdio: 'pipe', env: { ...process.env, NO_STORE_API_DIR: dir },
    })
    return { code: 0, out }
  } catch (err) {
    const e = err as { status?: number; stderr?: string }
    return { code: e.status ?? -1, out: e.stderr ?? '' }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const FAILS = `
export async function GET() {
  const s = await auth()
  if (!s) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}`

const PASSES_WRAPPED = `
async function getHandler() { return NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
export const GET = withNoStore(getHandler)`

const PASSES_EXPLICIT = `
export async function GET() {
  if (!(await auth())) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  return noStore(NextResponse.json({ ok: true }))
}`

describe('unprotectedGetAnswers', () => {
  it('names the early return that has no header', () => {
    expect(unprotectedGetAnswers(FAILS)).toEqual([4])
  })
  it('accepts a wrapped GET and one that sets the header on each answer', () => {
    expect(unprotectedGetAnswers(PASSES_WRAPPED)).toEqual([])
    expect(unprotectedGetAnswers(PASSES_EXPLICIT)).toEqual([])
  })
  it('ignores a route with no GET, and a bare answer in POST', () => {
    expect(unprotectedGetAnswers(`export async function POST() { return NextResponse.json({}) }`)).toBeNull()
    expect(
      unprotectedGetAnswers(`export async function GET() { return noStoreJson({}) }
export async function POST() { return NextResponse.json({}) }`),
    ).toEqual([])
  })
  it('does not take a comment as the header', () => {
    expect(
      unprotectedGetAnswers(`export async function GET() {
  // private, no-store
  return NextResponse.json({ ok: true })
}`),
    ).toEqual([3])
  })
  it('fails a GET that returns a helper answer with no header (#4937)', () => {
    for (const call of ['adminErrorResponse(e)', 'unauthorized()', 'invalidUuidResponse(id)', "refusalResponse(e, 'x')"]) {
      expect(unprotectedGetAnswers(`export async function GET() {\n  return ${call}\n}`)).toEqual([2])
    }
  })
  it('accepts a helper answer that is wrapped, or whose GET is', () => {
    expect(unprotectedGetAnswers(`export async function GET() {\n  return noStore(adminErrorResponse(e))\n}`)).toEqual([])
    expect(
      unprotectedGetAnswers(`export async function GET() {
  const bad = invalidUuidResponse(id)
  if (bad) return noStore(bad)
  return noStoreJson({})
}`),
    ).toEqual([])
    expect(unprotectedGetAnswers(`async function h() { return adminErrorResponse(e) }\nexport const GET = withNoStore(h)`)).toEqual([])
  })
  it('does not take no-store text in an argument as the header (#4937)', () => {
    expect(
      unprotectedGetAnswers(`export async function GET() {
  return NextResponse.json(await fetch(u, { cache: 'no-store' }).then(r => r.json()))
}`),
    ).toEqual([2])
  })
  it('fails closed on a GET shape it cannot read', () => {
    expect(unprotectedGetAnswers(`const GET = async () => NextResponse.json({})\nexport { GET }`)).toEqual([-1])
  })
})

describe('the rule over a temp tree', () => {
  it('fails a route whose 401 has no header', () => {
    const r = runOver({ 'a/route.ts': FAILS })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('a/route.ts')
  })
  it('passes a tree of compliant routes', () => {
    expect(runOver({ 'a/route.ts': PASSES_WRAPPED, 'b/route.ts': PASSES_EXPLICIT }).code).toBe(0)
  })
  it('fails a tree whose GET returns a helper answer', () => {
    const r = runOver({ 'a/route.ts': `export async function GET() { return adminErrorResponse(e) }` })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('a/route.ts')
  })
  it('still fails max-age', () => {
    const r = runOver({ 'a/route.ts': `export const GET = withNoStore(async () => new Response('x', { headers: { 'Cache-Control': 'public, max-age=60' } }))` })
    expect(r.code).not.toBe(0)
  })
  it('passes over the real tree', () => {
    expect(execFileSync('node', [script], { encoding: 'utf8' })).toMatch(/0 with an answer lacking/)
  })
})
