/**
 * #5232: every report url the code writes must come through `claude_ro.error_event_counts` unmasked,
 * or unrelated faults merge into one `:x` row. The urls are read from the source, so a new label
 * fails here until the generator lists it.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import ts from 'typescript'
import type { Pool, PoolClient } from 'pg'
import { migrationTestLock } from './migration-test-lock'
import { AI_SECTIONS } from '@/lib/ai/instrument'
import { NUTRITION_DAY_PATH } from '@trainingai/shared/assistant/key'

const DATABASE_URL = process.env.DATABASE_URL
const canRun = !!DATABASE_URL && !/railway|rlwy\.net/i.test(DATABASE_URL)
const ROOT = process.cwd()
// Its own day, so no other file's rows share the bucket.
const AT = '2001-03-09T05:10:00Z'

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e => {
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) return e.name === '__tests__' || e.name === '__check_fixture__' || e.name === 'node_modules' ? [] : sources(path)
    return /\.tsx?$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name) ? [path] : []
  })
}

/** Calls whose object argument carries the report's `url` (or, for lost reads, its `route`). */
const BY_PROPERTY: Record<string, 'url' | 'route'> = {
  reportServerError: 'url', reportAiFailure: 'url', reportRollupStepErrors: 'url', reportClientError: 'url',
  insertErrorEvent: 'url', values: 'url', lostReads: 'route', reportLostReadOnce: 'route',
}
/** Calls that take the label itself, at this argument. */
const BY_ARGUMENT: Record<string, { at: number; label: (s: string) => string }> = {
  withFaultAnswers: { at: 0, label: s => s },
  revokeOuraGrantAfterCommit: { at: 2, label: s => s },
  readOuraGrantBestEffort: { at: 2, label: s => s },
  reportOuraCloudIssue: { at: 0, label: s => `oura:${s.split(':')[0]}` },
  recordPruneFailure: { at: 1, label: s => `prune:${s}` },
  reportWithheldOnce: { at: 2, label: s => `${s}:lost-read` },
  reportStoredWithoutReadOnce: { at: 2, label: s => `${s}:stored-without-read` },
}

/**
 * Urls the source builds at run time. Each needs a line here saying what it can be: the values, or
 * nothing because it only passes on what a caller (read above) gave it.
 */
const BUILT: Record<string, string[]> = {
  'lib/ai/instrument.ts `ai:${meta.section}`': Object.keys(AI_SECTIONS).map(s => `ai:${s}`),
  'lib/data/postgres/slices/oura.ts `prune:${table}`': [],
  'lib/health/withheld-write-report.ts `${what}:lost-read`': [],
  'lib/health/withheld-write-report.ts `${what}:stored-without-read`': [],
  "lib/oura/cloud/report.ts `oura:${kind.split(':')[0]}`": [],
  // `kind` is handed down by callers in the webhook and backfill, all under those two prefixes.
  'lib/oura/cloud/ingest.ts kind': ['oura:webhook-heartrate', 'oura:connect-backfill'],
  // The path of the route that opened the door with an assistant key (#5287).
  'lib/api/assistant-door.ts door.url': ['/api/mcp', NUTRITION_DAY_PATH],
  // Declared in the shared package, so the phone shows the same path.
  'lib/assistant/nutrition-day.ts NUTRITION_DAY_PATH': [NUTRITION_DAY_PATH],
  'app/api/oura/webhook/route.ts `webhook-signature:${verdict}`': ['oura:webhook-signature'],
  'lib/oura/cloud/backfill.ts `connect-backfill:${result.error}`': ['oura:connect-backfill'],
  'lib/oura/cloud/freshness.ts `freshness:${label}`': ['oura:freshness'],
  'lib/oura/cloud/reconcile.ts `reconcile:${outcome}`': ['oura:reconcile'],
  'lib/oura/cloud/webhook.ts `webhook-delete:unhandled-${event.data_type}`': ['oura:webhook-delete'],
  'lib/oura/cloud/webhook.ts `webhook:parse-failed:${event.data_type}`': ['oura:webhook'],
  'app/workout/error.tsx (typeof window !== "undefined" ? window.location.href : "") + "#workout-boundary"': ['/workout#workout-boundary'],
  // Pass-throughs of a url read above, or of a device's own.
  'lib/coach/domains/lift-preference.ts c.url': [],
  'lib/data/postgres/adapter.ts event.url': [],
  'lib/observability.ts context?.url': [],
  // Parameters handed on: the callers are read above.
  'lib/account/revoke-oura-grant.ts url': [],
  'lib/api/fault-answers.ts url': [],
  'lib/ai/retry.ts context': [],
  'lib/lost-read-report.ts context': [],
  'lib/oura-ble/report-step-errors.ts context': [],
}

/** The calls whose report object is this argument, so one handed over as a variable is noticed. */
const OBJECT_AT: Record<string, number> = { reportServerError: 1, reportAiFailure: 1 }

/** The `const` a name refers to where it is used, or `param` when the caller supplies it. */
function declarationOf(name: ts.Identifier): ts.VariableDeclaration | 'param' | null {
  for (let at: ts.Node = name; at.parent; at = at.parent) {
    const scope = at.parent
    if (ts.isFunctionLike(scope) && scope.parameters.some(p => p.name.getText() === name.text)) return 'param'
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue
      const found = statement.declarationList.declarations.find(d => d.name.getText() === name.text)
      if (found) return found
    }
  }
  return null
}

const readSources = () => ['app', 'lib', 'components', 'packages/shared/src'].flatMap(sources)
  .map(file => [file, readFileSync(join(ROOT, file), 'utf8')] as const)

function collect(files: ReadonlyArray<readonly [string, string]> = readSources()) {
  const labels = new Map<string, string>()
  const unknown: string[] = []
  const used = new Set<string>()
  for (const [file, text] of files) {
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    // walking-plan has its own `reportWithheldOnce(userId, week, reads)`.
    const ownWithheld = /function reportWithheldOnce\(userId: string, week/.test(text)

    const add = (node: ts.Expression, label: (s: string) => string) => {
      if (node.kind === ts.SyntaxKind.NullKeyword) return
      if (ts.isStringLiteralLike(node)) { labels.set(label(node.text), file); return }
      if (ts.isConditionalExpression(node)) { add(node.whenTrue, label); add(node.whenFalse, label); return }
      // A request's own path is a route folder, which the generator reads from git.
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'pathname') return
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
        add(node.left as ts.Expression, label); add(node.right, label); return
      }
      const key = `${file} ${node.getText()}`
      if (key in BUILT) { used.add(key); for (const v of BUILT[key]) labels.set(v, file); return }
      unknown.push(key)
    }

    /** A label named rather than written: read from its `const`, else it must be listed in BUILT. */
    const named = (node: ts.Identifier, label: (s: string) => string) => {
      const found = declarationOf(node)
      add(found && found !== 'param' && found.initializer ? found.initializer : node, label)
    }

    const properties = (node: ts.Node, name: string) => {
      const label = (s: string) => name === 'route' ? `${s}:lost-read` : s
      if (ts.isPropertyAssignment(node) && node.name.getText() === name) {
        if (ts.isIdentifier(node.initializer) && node.initializer.text !== 'undefined') named(node.initializer, label)
        else add(node.initializer, label)
        return
      }
      if (ts.isShorthandPropertyAssignment(node) && node.name.text === name) { named(node.name, label); return }
      ts.forEachChild(node, child => properties(child, name))
    }

    /** The whole report object handed over by name: follow it to its `const`, or say it cannot be read. */
    const whole = (node: ts.Expression, name: string) => {
      if (ts.isObjectLiteralExpression(node)) {
        for (const p of node.properties) if (ts.isSpreadAssignment(p)) whole(p.expression, name)
        return
      }
      if (!ts.isIdentifier(node) || node.text === 'undefined') return
      const found = declarationOf(node)
      if (found && found !== 'param' && found.initializer && ts.isObjectLiteralExpression(found.initializer)) {
        properties(found.initializer, name)
        whole(found.initializer, name)
      } else add(node, s => s)
    }

    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : node.expression.getText()
        // `.values(` is only a report when it writes `error_events`.
        const wanted = callee === 'values' && !node.expression.getText().includes('errorEvents') ? undefined : BY_PROPERTY[callee]
        if (wanted) for (const arg of node.arguments) properties(arg, wanted)
        const object = node.arguments[OBJECT_AT[callee]]
        if (object) whole(object, 'url')
        const direct = BY_ARGUMENT[callee]
        const arg = direct && node.arguments[direct.at]
        // The definitions and pass-throughs take a variable; their callers are what is read.
        if (arg && !(callee === 'reportWithheldOnce' && ownWithheld)) {
          // A parameter handed on is not skipped on trust: it needs its line in BUILT.
          if (ts.isIdentifier(arg)) named(arg, direct.label)
          else add(arg, direct.label)
        }
      }
      // `callWithRetry(..., { reportContext: { url } })`
      if (ts.isPropertyAssignment(node) && node.name.getText() === 'reportContext') properties(node.initializer, 'url')
      ts.forEachChild(node, visit)
    }
    visit(tree)
  }
  return { labels, unknown, stale: Object.keys(BUILT).filter(k => !used.has(k)) }
}

describe('report urls in the code (#5232)', () => {
  const found = collect()

  it('are all written out, or listed in BUILT', () => {
    expect(found.unknown, 'say what this url can be, in BUILT').toEqual([])
    expect(found.stale, 'no longer in the source: remove from BUILT').toEqual([])
    // The scan itself: one of each shape.
    for (const label of ['ai:coach', 'prune:rr_intervals', 'day-log:lost-read', 'body-battery:lost-read',
      'set log (workout_log):stored-without-read', 'oura:webhook', '/api/friends/[id]', 'sync-provider#initSQLite']) {
      expect([...found.labels.keys()], label).toContain(label)
    }
  })

  const scan = (code: string) => collect([['made-up.ts', code]])

  it.each([
    ['a shorthand', `const url = '/api/made-up'\nreportServerError(e, { url })`],
    ['a variable', `const LABEL = '/api/made-up'\nreportServerError(e, { url: LABEL })`],
    ['a variable as the label itself', `const url = '/api/made-up'\nexport const GET = withFaultAnswers(url, handler)`],
    ['a whole report object', `const context = { url: '/api/made-up' }\nreportServerError(e, context)`],
    ['a spread report object', `const context = { url: '/api/made-up' }\nreportServerError(e, { ...context, userId })`],
  ])('reads %s', (_shape, code) => {
    expect([...scan(code).labels.keys()]).toEqual(['/api/made-up'])
    expect(scan(code).unknown).toEqual([])
  })

  it.each([
    ['a parameter as the label itself', `function f(url: string) { withFaultAnswers(url, handler) }`],
    ['a shorthand parameter', `function f(url: string) { reportServerError(e, { url }) }`],
    ['a shorthand it cannot follow', `const url = pick()\nreportServerError(e, { url })`],
    ['a reassigned variable', `let url = '/api/made-up'\nreportServerError(e, { url })`],
    ['a report object it cannot follow', `function f(context: C) { reportServerError(e, context) }`],
  ])('says it cannot read %s', (_shape, code) => {
    expect(scan(code).unknown).toHaveLength(1)
  })

  describe.skipIf(!canRun)('through the view', () => {
    let pool: Pool
    let client: PoolClient
    const lock = migrationTestLock(() => pool)

    beforeAll(async () => {
      const { getPool } = await import('@/lib/data/postgres/client')
      pool = getPool()
      await lock.acquire()
      client = await pool.connect()
      await client.query(`SELECT set_config('app.claude_ro_owner', gen_random_uuid()::text, false)`)
    }, 60_000)

    afterAll(async () => {
      await client.query(`DELETE FROM error_events WHERE created_at >= '2001-03-09' AND created_at < '2001-03-10'`)
      await client.query('RESET app.claude_ro_owner')
      client.release(true)
      await lock.release()
    })

    it('come out as they were written', async () => {
      const urls = [...found.labels.keys()]
      await client.query(
        `INSERT INTO error_events (source, message, url, created_at) SELECT 'server', 'made-up', u, $2 FROM unnest($1::text[]) u`,
        [urls, AT])
      const { rows } = await client.query<{ path: string }>(
        `SELECT path FROM claude_ro.error_event_counts WHERE hour = date_trunc('hour', $1::timestamptz)`, [AT])
      const shown = new Set(rows.map(r => r.path))
      expect(urls.filter(u => !shown.has(u)).map(u => `${u}  (${found.labels.get(u)})`), 'add it to the generator').toEqual([])
    })
  })
})
