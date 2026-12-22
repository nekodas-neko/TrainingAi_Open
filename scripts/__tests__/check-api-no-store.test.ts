/**
 * #4939: a GET route is exported as `withNoStore(...)`, and that is the only shape that passes. The
 * walker is pointed at a temp tree so the real routes are not touched.
 */
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getExportIsWrapped } = require('../check-api-no-store.js') as {
  getExportIsWrapped: (src: string) => boolean | null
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

const UNWRAPPED_FN = `
export async function GET() {
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}`
const WRAPPED = `
async function getHandler() { return NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
export const GET = withNoStore(getHandler)`
const WRAPPED_INNER = `export const GET = withNoStore(withFaultAnswers('/api/x', handleGet))`

describe('getExportIsWrapped', () => {
  it('fails an `export async function GET`, even one that names the header itself', () => {
    expect(getExportIsWrapped(UNWRAPPED_FN)).toBe(false)
  })
  it('passes a wrapped GET, with or without withFaultAnswers inside', () => {
    expect(getExportIsWrapped(WRAPPED)).toBe(true)
    expect(getExportIsWrapped(WRAPPED_INNER)).toBe(true)
  })
  it('fails every other way of exporting GET', () => {
    for (const src of [
      `export const GET = withFaultAnswers('/api/x', h)`,
      `export const GET = handler`,
      `export const GET = async () => noStoreJson({})`,
      `const GET = withNoStore(h)\nexport { GET }`,
      `export const { GET, POST } = handlers`,
      `export { handler as GET } from './h'`,
    ]) expect(getExportIsWrapped(src)).toBe(false)
  })
  it('ignores a route with no GET', () => {
    expect(getExportIsWrapped(`export async function POST() { return NextResponse.json({}) }`)).toBeNull()
  })
  it('does not take a comment for the wrapper', () => {
    expect(getExportIsWrapped(`// export const GET = withNoStore(h)\nexport async function GET() {}`)).toBe(false)
  })
})

describe('the rule over a temp tree', () => {
  it('fails an unwrapped GET and names the file', () => {
    const r = runOver({ 'a/route.ts': UNWRAPPED_FN })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('a/route.ts')
  })
  it('passes a tree of wrapped routes', () => {
    expect(runOver({ 'a/route.ts': WRAPPED, 'b/route.ts': WRAPPED_INNER }).code).toBe(0)
  })
  it('still fails max-age on a wrapped GET', () => {
    const r = runOver({ 'a/route.ts': `export const GET = withNoStore(async () => new Response('x', { headers: { 'Cache-Control': 'public, max-age=60' } }))` })
    expect(r.code).not.toBe(0)
  })
  it('passes over the real tree', () => {
    expect(execFileSync('node', [script], { encoding: 'utf8' })).toMatch(/0 not exported as withNoStore/)
  })
})
