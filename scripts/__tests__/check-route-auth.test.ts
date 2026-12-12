/**
 * #4600: every API handler checks the session, or is on the allow-list with a reason.
 *
 * The rule exists because each handler calls `auth()` itself and nothing checked that a new one did.
 * These pin that it fails on a route with its check removed, that a comment naming `auth()` is not a
 * check, and that the allow-list cannot grow an entry without a reason.
 */
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, rmSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fixtureChildDir } from '../lib/fixture-dirs'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { unguardedHandlers, loadAllowlist } = require('../check-route-auth.js') as {
  unguardedHandlers: (src: string) => string[]
  loadAllowlist: () => Record<string, string>
}

const root = path.join(__dirname, '..', '..')
const TAG = 'route-auth'

const run = (env: Record<string, string> = {}): { code: number; out: string } => {
  try {
    const out = execFileSync('node', [path.join(root, 'scripts', 'check-route-auth.js')], {
      cwd: root, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, SCAN_CHECK_FIXTURES: '', ...env },
    })
    return { code: 0, out }
  } catch (err) {
    const e = err as { status?: number; stderr?: string }
    return { code: e.status ?? -1, out: e.stderr ?? '' }
  }
}

// Route files have their declarations at column 0, which is what the rule reads.
const flat = (s: string) => s.replace(/^[ \t]+/gm, '')

describe('unguardedHandlers', () => {
  it('passes a handler that calls auth()', () => {
    expect(unguardedHandlers(`export async function GET() { const s = await auth(); return s }`)).toEqual([])
  })
  it('fails a handler with no check', () => {
    expect(unguardedHandlers(`export async function POST(req) { return json({ ok: true }) }`)).toEqual(['POST'])
  })
  it('names only the handler that lost its check', () => {
    const src = `
      export async function GET() { const s = await auth(); return s }
      export async function DELETE() { return json({}) }`
    expect(unguardedHandlers(flat(src))).toEqual(['DELETE'])
  })
  it('does not take a comment or a string as a check', () => {
    const src = `export async function GET() {
      // const s = await auth()
      /* requireAdmin( */
      return json({ note: 'auth(' })
    }`
    expect(unguardedHandlers(flat(src))).toEqual(['GET'])
  })
  it('follows a same-file helper the handler calls', () => {
    const src = `
      async function who() { return (await auth())?.user?.id }
      export async function GET() { return json({ id: await who() }) }`
    expect(unguardedHandlers(flat(src))).toEqual([])
  })
  it('does not credit a helper the handler never calls', () => {
    const src = `
      async function who() { return (await auth())?.user?.id }
      export async function GET() { return json({}) }`
    expect(unguardedHandlers(flat(src))).toEqual(['GET'])
  })
  it('accepts the admin and wrapper checks', () => {
    expect(unguardedHandlers(`export async function GET() { await requireAdmin(id) }`)).toEqual([])
    expect(unguardedHandlers(`export async function POST(r) { return withCheckinRoute(r, 'save', null, run) }`)).toEqual([])
  })
  it('sees handlers exported as a destructure or a list', () => {
    expect(unguardedHandlers(`export const { GET, POST } = handlers`)).toEqual(['GET', 'POST'])
    expect(unguardedHandlers(`const GET = async () => json({})\nexport { GET }`)).toEqual(['GET'])
  })
  it('does not let a route with no visible handler pass', () => {
    expect(unguardedHandlers(`export * from './impl'`)).toEqual(['(no handler found)'])
  })
})

describe('the rule over the real tree', () => {
  it('passes today', () => {
    expect(run().code).toBe(0)
  })

  it('fails on a copy of a real route with its session check removed', () => {
    const rel = 'app/api/achievements/route.ts'
    const original = readFileSync(path.join(root, rel), 'utf8')
    expect(original).toMatch(/\bauth\s*\(/)
    const stripped = original.replace(/\bawait auth\s*\(\s*\)/g, 'null as unknown as { user?: { id?: string } } | null')
    expect(stripped).not.toBe(original)
    const dir = path.join(root, 'app/api/achievements', '__check_fixture__', fixtureChildDir(TAG))
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'route.ts'), stripped)
      expect(run().code).toBe(0) // invisible unless asked to scan fixtures
      const r = run({ SCAN_CHECK_FIXTURES: TAG })
      expect(r.code).not.toBe(0)
      expect(r.out).toContain('has no session check')
    } finally {
      rmSync(path.join(root, 'app/api/achievements', '__check_fixture__'), { recursive: true, force: true })
    }
  })
})

describe('the allow-list cannot grow silently', () => {
  it('gives every entry a reason of at least a short sentence', () => {
    for (const [key, reason] of Object.entries(loadAllowlist())) {
      expect(typeof reason, key).toBe('string')
      expect(reason.trim().length, key).toBeGreaterThanOrEqual(30)
    }
  })

  const withList = (list: Record<string, string>) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'route-auth-'))
    try {
      const file = path.join(dir, 'list.json')
      writeFileSync(file, JSON.stringify(list))
      return run({ ROUTE_AUTH_ALLOWLIST: file })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('fails on an entry with an empty reason', () => {
    const r = withList({ ...loadAllowlist(), 'app/api/version/route.ts:GET': '' })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('needs a one-line reason')
  })
  it('fails on an entry for a handler that checks the session', () => {
    const r = withList({ ...loadAllowlist(), 'app/api/achievements/route.ts:GET': 'public for no reason at all, long enough' })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('remove the entry')
  })
  it('fails on an entry for a route that is gone', () => {
    const r = withList({ ...loadAllowlist(), 'app/api/not-a-route/route.ts:GET': 'a route that was deleted long ago' })
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('not a route file')
  })
  it('fails when a public route is missing from the list', () => {
    const list = loadAllowlist()
    delete list['app/api/status/route.ts:GET']
    const r = withList(list)
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('app/api/status/route.ts')
  })
})
