/**
 * #4939: a GET route is exported as `withNoStore(...)`, and that is the only shape that passes. A
 * write handler is wrapped too (#4982). The walker is pointed at a temp tree standing in for `app/`,
 * so the real routes are not touched.
 */
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getExportIsWrapped } = require('../check-api-no-store.js') as {
  getExportIsWrapped: (src: string, method?: string) => boolean | null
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
      encoding: 'utf8', stdio: 'pipe', env: { ...process.env, NO_STORE_APP_DIR: dir },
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

describe('exemptions, by path under app/ (#4945)', () => {
  const CACHED = `export const GET = withNoStore(async () => new Response('x', { headers: { 'Cache-Control': 'public, max-age=60' } }))`

  it('lets an exempt route cache, and fails a look-alike path', () => {
    expect(runOver({ 'api/version/route.ts': CACHED }).code).toBe(0)
    for (const rel of ['api/version2/route.ts', 'api/x/api/version/route.ts']) {
      const r = runOver({ [rel]: CACHED })
      expect(r.code).not.toBe(0)
      expect(r.out).toContain(rel)
    }
  })

  const devices = (body: string) => `
function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
export async function GET() {
  ${body}
}`
  const DEVICES = 'api/auth/native-session/devices/route.ts'

  it('passes the devices route while every answer goes through its json()', () => {
    expect(runOver({ [DEVICES]: devices(`if (!x) return json({ error: 'Unauthorized' }, 401);\n  return json({ devices: [] });`) }).code).toBe(0)
  })

  it('fails the devices route when an answer drops the header', () => {
    for (const src of [
      devices(`return json({});`).replace('private, no-store', 'private'),
      devices(`if (!x) return NextResponse.json({}, { status: 401 });\n  return json({});`),
      devices(`if (!x) return new Response(null, { status: 401 });\n  return json({});`),
      devices(`if (!x) return tooManyRequests();\n  return json({});`),
    ]) {
      const r = runOver({ [DEVICES]: src })
      expect(r.code).not.toBe(0)
      expect(r.out).toContain(DEVICES)
    }
  })

  // The stripper blanks a template's `${}` with the rest of it, and reads a quote inside a regex as
  // the start of a string. A response hidden either way still has to be seen.
  it('fails the devices route when the stray answer is inside `${}` or after a regex with a quote', () => {
    for (const src of [
      devices('const t = `${new Response(null, { status: 401 })}`;\n  return json({});'),
      devices(`const re = /'/; const r = new Response(null, { status: 401 });\n  return json({});`),
      devices(`const re = /'/; if (!x) return tooManyRequests();\n  return json({});`),
      devices('const t = `${(() => { return tooManyRequests() })()}`;\n  return json({});'),
    ]) {
      const r = runOver({ [DEVICES]: src })
      expect(r.code).not.toBe(0)
      expect(r.out).toContain(DEVICES)
    }
  })

  it('fails a sign-in route that stops setting the header', () => {
    const rel = 'mobile-signin/begin/route.ts'
    const src = `export async function GET() { res.headers.set('Cache-Control', 'private, no-store'); return res }`
    expect(runOver({ [rel]: src }).code).toBe(0)
    expect(runOver({ [rel]: `export async function GET() { return res }` }).code).not.toBe(0)
    expect(runOver({ 'mobile-signin/other/route.ts': src }).code).not.toBe(0)
  })

  it('says how many routes are exempt', () => {
    expect(execFileSync('node', [script], { encoding: 'utf8' })).toContain('7 route(s) exempt')
  })
})

describe('write handlers (#4982)', () => {
  const POST_ONLY = `export async function POST() { return NextResponse.json({}) }`

  it('fails a POST-only route that is not wrapped, and names it', () => {
    const r = runOver({ 'api/sync/other/route.ts': POST_ONLY })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('api/sync/other/route.ts POST')
  })

  it('passes either wrapper', () => {
    expect(runOver({
      'api/a/route.ts': `export const POST = withNoStore(handle)`,
      'api/b/route.ts': `export const PATCH = withFaultAnswers('/api/b', handle)\nexport const DELETE = withNoStore(handle)`,
    }).code).toBe(0)
  })

  it('sees a handler declared after another in one `export const`', () => {
    for (const src of [
      `export const a = 1, POST = handle`,
      `export const a = withNoStore(h),\n  POST: Handler = handle`,
    ]) {
      expect(getExportIsWrapped(src, 'POST')).toBe(false)
      const r = runOver({ 'api/a/route.ts': src })
      expect(r.code).not.toBe(0)
      expect(r.out).toContain('api/a/route.ts POST')
    }
    expect(getExportIsWrapped(`export const a = 1\nconst same = POST === other`, 'POST')).toBeNull()
  })

  it('lets a listed older handler through, but not a new method beside it', () => {
    expect(runOver({ 'api/account/route.ts': `export async function DELETE() {}` }).code).toBe(0)
    const r = runOver({ 'api/account/route.ts': `export async function DELETE() {}\nexport async function PUT() {}` })
    expect(r.out).toContain('api/account/route.ts PUT')
    expect(r.out).not.toContain('api/account/route.ts DELETE')
  })

  it('fails a listed line that no longer applies, so the list only shrinks', () => {
    const r = runOver({ 'api/account/route.ts': `export const DELETE = withNoStore(handle)` })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('api/account/route.ts DELETE')
  })

  it('keeps GET to withNoStore itself', () => {
    expect(getExportIsWrapped(`export const GET = withFaultAnswers('/api/x', h)`)).toBe(false)
    expect(getExportIsWrapped(`export const POST = withFaultAnswers('/api/x', h)`, 'POST')).toBe(true)
  })
})

// The script cannot know what the list held yesterday, so this pins it. Converting a handler (#4983)
// lowers the numbers and changes the digest; adding one, or swapping one for another, fails here.
describe('the list of older unwrapped write handlers', () => {
  it('holds exactly these', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const list = require('../no-store-unwrapped-writes.json') as Record<string, string[]>
    const lines = Object.entries(list).flatMap(([file, methods]) => methods.map((m) => `${file} ${m}`)).sort()
    expect({
      files: Object.keys(list).length,
      handlers: lines.length,
      digest: createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16),
    }).toEqual({ files: 156, handlers: 181, digest: 'caae92481b33f41d' })
  })
})

describe('edges (#4945)', () => {
  it('does not take quoted code for the wrapper', () => {
    for (const quote of ["'", '"', '`']) {
      const src = `const s = ${quote}export const GET = withNoStore(h)${quote}\nexport async function GET() {}`
      expect(getExportIsWrapped(src)).toBe(false)
    }
  })

  it('fails `export * from`', () => {
    const r = runOver({ 'api/a/route.ts': `export * from './handlers'` })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('api/a/route.ts')
  })

  it('walks outside app/api', () => {
    const r = runOver({ 'some-page/route.ts': UNWRAPPED_FN })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('some-page/route.ts')
  })
})
