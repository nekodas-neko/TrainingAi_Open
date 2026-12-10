// A choke point for "a row of a watched table was written", under every writer at once (#4480).
//
// The pool hands every statement, from every route, sync handler, import and job, to one of its
// clients, so wrapping `client.query` sees them all, drizzle builder and raw `sql` alike. A
// statement is a write to a watched table when it names one after INSERT INTO, UPDATE, DELETE FROM,
// MERGE INTO, COPY or TRUNCATE. The match is on text and errs towards more: a hit that is not really
// a write only empties a memo early.
//
// `onWrite` runs when the statement settles (the write has happened), and, for a statement inside a
// transaction, again after COMMIT, which is when other connections can see it. The first alone is
// enough outside a transaction; the second is what stops a read that ran between the statement and the
// commit from putting its pre-commit answer back for good.
//
// The statement carries no user, so `onWrite` is "something changed", not "this user's rows changed".
//
// Each statement's text is checked for a write first and on its own, whatever it starts with, so
// `BEGIN; UPDATE body_metrics ...; COMMIT` in one call counts. The write check runs on the text as
// sent AND on the text with comments stripped: stripped, so `INSERT INTO /* c */ set_logs` counts;
// as sent, because the stripper knows nothing of quotes, and a `--` or `/*` inside a string literal
// would otherwise swallow a real write that follows it (`SELECT '--'; UPDATE users ...`). Either hit
// counts, which errs towards more.
// Transaction state (`BEGIN`, `COMMIT`, `ROLLBACK`) changes when the call is made: a pg client runs
// its queries in the order they were called, so call order is run order.

import { logError } from '@/lib/observability/log-error'

type QueryFn = (...args: unknown[]) => unknown
interface WatchableClient { query: QueryFn }

export function watchedWriteMatcher(tables: readonly string[]): (sqlText: string) => boolean {
  const names = tables.map(t => t.replace(/[^\w]/g, '')).join('|')
  const write = new RegExp(
    `\\b(?:insert\\s+into|update|delete\\s+from|merge\\s+into|copy|truncate(?:\\s+table)?)\\s+(?:only\\s+)?(?:"?public"?\\.)?"?(?:${names})"?(?![\\w])`, 'i')
  const truncate = /^\s*truncate\b/i
  return text => write.test(text) || truncate.test(text)
}

const CONTROL = /(?:^|;)\s*(begin|start\s+transaction|commit|end|rollback(?!\s+to\b))\b/gi
const LINE_COMMENTS = /--[^\n]*/g
const BLOCK_COMMENTS = /\/\*[\s\S]*?\*\//g
// Stripping is for hand-written SQL. Beyond this length a text is left as sent: an opener with no
// closer makes the block pattern rescan, and nothing this long is written with comments in the way.
const STRIP_LIMIT = 100_000

function stripComments(raw: string): string {
  if (raw.length > STRIP_LIMIT) return raw
  let text = raw
  if (text.includes('*/')) text = text.replace(BLOCK_COMMENTS, ' ')
  if (text.includes('--')) text = text.replace(LINE_COMMENTS, ' ')
  return text
}

/** Never let a throwing drop stop a query's callback or reject its promise. */
function guarded(run: () => void): () => void {
  return () => { try { run() } catch (e) { try { logError('[write-watch] drop failed:', e) } catch { /* nothing more to do */ } } }
}

export function watchClientWrites(client: WatchableClient, isWatchedWrite: (sqlText: string) => boolean, onWrite: () => void): void {
  // A pg client has `query` on its prototype. Looked up on each call rather than captured, so a test
  // that spies on `pg.Client.prototype.query` after this client connected still sees every statement.
  const own = Object.prototype.hasOwnProperty.call(client, 'query') ? client.query : null
  const original = { apply: (self: unknown, a: unknown[]) => (own ?? (Object.getPrototypeOf(client) as WatchableClient).query).apply(self, a) }
  const run = guarded(onWrite)
  let inTx = false
  let dirty = false
  client.query = function watchedQuery(...args: unknown[]) {
    const first = args[0]
    const raw = typeof first === 'string' ? first : typeof (first as { text?: unknown } | null)?.text === 'string' ? (first as { text: string }).text : null
    if (raw == null) return original.apply(client, args)
    const text = raw.includes('/*') || raw.includes('--') ? stripComments(raw) : raw
    let drop = false
    for (const m of text.matchAll(CONTROL)) {
      const word = m[1].toLowerCase()
      if (word === 'begin' || word.startsWith('start')) { if (!inTx) { inTx = true; dirty = false } }
      else if (word === 'commit' || word === 'end') { if (dirty) drop = true; inTx = false; dirty = false }
      else { inTx = false; dirty = false }
    }
    if (isWatchedWrite(raw) || (text !== raw && isWatchedWrite(text))) {
      drop = true
      if (inTx) dirty = true // still open after this text: its COMMIT must empty the memo again
    }
    if (!drop) return original.apply(client, args)
    const last = args[args.length - 1]
    if (typeof last === 'function') {
      args[args.length - 1] = (...cb: unknown[]) => { run(); return (last as QueryFn)(...cb) }
      return original.apply(client, args)
    }
    const result = original.apply(client, args)
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      // The caller gets this promise, not the original: a rejection stays visible to a caller that does
      // not handle it, and is handled (once) for one that does.
      return (result as Promise<unknown>).then(v => { run(); return v }, e => { run(); throw e })
    }
    return result
  } as QueryFn
}
