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

type QueryFn = (...args: unknown[]) => unknown
interface WatchableClient { query: QueryFn }

export function watchedWriteMatcher(tables: readonly string[]): (sqlText: string) => boolean {
  const names = tables.map(t => t.replace(/[^\w]/g, '')).join('|')
  const write = new RegExp(
    `\\b(?:insert\\s+into|update|delete\\s+from|merge\\s+into|copy|truncate(?:\\s+table)?)\\s+(?:only\\s+)?(?:"?public"?\\.)?"?(?:${names})"?(?![\\w])`, 'i')
  const truncate = /^\s*truncate\b/i
  return text => write.test(text) || truncate.test(text)
}

const BEGIN = /^\s*(?:begin|start\s+transaction)\b/i
const COMMIT = /^\s*(?:commit|end)\b/i
const ROLLBACK = /^\s*rollback\b(?!\s+to\b)/i

export function watchClientWrites(client: WatchableClient, isWatchedWrite: (sqlText: string) => boolean, onWrite: () => void): void {
  // A pg client has `query` on its prototype. Looked up on each call rather than captured, so a test
  // that spies on `pg.Client.prototype.query` after this client connected still sees every statement.
  const own = Object.prototype.hasOwnProperty.call(client, 'query') ? client.query : null
  const original = { apply: (self: unknown, a: unknown[]) => (own ?? (Object.getPrototypeOf(client) as WatchableClient).query).apply(self, a) }
  let inTx = false
  let dirty = false
  client.query = function watchedQuery(...args: unknown[]) {
    const first = args[0]
    const text = typeof first === 'string' ? first : typeof (first as { text?: unknown } | null)?.text === 'string' ? (first as { text: string }).text : null
    if (text == null) return original.apply(client, args)
    let after: (() => void) | null = null
    if (BEGIN.test(text)) { inTx = true; dirty = false }
    else if (COMMIT.test(text)) { after = () => { const d = dirty; inTx = false; dirty = false; if (d) onWrite() } }
    else if (ROLLBACK.test(text)) { inTx = false; dirty = false }
    else if (isWatchedWrite(text)) {
      if (inTx) dirty = true
      after = onWrite
    }
    if (!after) return original.apply(client, args)
    const run = after
    const last = args[args.length - 1]
    if (typeof last === 'function') {
      args[args.length - 1] = (...cb: unknown[]) => { run(); return (last as QueryFn)(...cb) }
      return original.apply(client, args)
    }
    const result = original.apply(client, args)
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') (result as Promise<unknown>).then(run, run)
    return result
  } as QueryFn
}
