// The one way to print a caught error (#4148).
//
// `console.error('…', err)` hands the whole error to the host's log. For a Drizzle query error that
// text is `Failed query: <sql>\nparams: <the real row values>`, so food names, weights, sleep and a
// password hash went to standard output and from there to the host's log store, while #3686, #3696
// and #4139 scrubbed only what is stored in the database and sent to Sentry. This prints what is
// diagnosable and nothing that is a value: the SQL shape (placeholders), the pg code, the constraint
// and table names, the scrubbed `detail`, and a scrubbed stack.
//
// Imports only `scrub-params.ts`, which imports nothing, so it is safe in every runtime and in the
// WebView bundle. `scripts/check-printed-errors.js` refuses a bare print of a caught error in `app/`
// and `lib/`; this file is the one place that prints one, and it prints strings only.
import { safeErrorChainText, scrubErrorStack, scrubPgDetail } from './scrub-params'

type Level = 'error' | 'warn'

function field(err: unknown, name: string): string | undefined {
  try {
    const v = (err as Record<string, unknown> | null | undefined)?.[name]
    return typeof v === 'string' && v.length > 0 ? v : undefined
  } catch { return undefined }
}

/** A thrown plain object has no useful `String()`; its `message` and `code` are what a person would read. */
function headline(err: unknown): string {
  if (err === null || typeof err !== 'object' || err instanceof Error) return safeErrorChainText(err)
  const message = field(err, 'message')
  const code = field(err, 'code')
  if (message === undefined && code === undefined) return safeErrorChainText(err)
  const text = message !== undefined ? safeErrorChainText(new Error(message)) : ''
  return code !== undefined ? `${text} [${code}]`.trim() : text
}

function firstOfAggregate(err: unknown): { count: number; error: unknown } | undefined {
  try {
    if (!(err instanceof AggregateError)) return undefined
    const errors = err.errors
    return Array.isArray(errors) && errors.length > 0 ? { count: errors.length, error: errors[0] } : undefined
  } catch { return undefined }
}

/** What a caught error looks like in a log: scrubbed message chain with pg codes, names, stack. */
export function describeCaughtError(err: unknown): string {
  const lines: string[] = [headline(err)]
  const first = firstOfAggregate(err)
  if (first) lines.push(`${first.count} errors; first: ${safeErrorChainText(first.error)}`)
  const seen = new Set<unknown>()
  let cur: unknown = err
  for (let depth = 0; depth < 8 && cur && typeof cur === 'object' && !seen.has(cur); depth++) {
    seen.add(cur)
    const constraint = field(cur, 'constraint')
    const table = field(cur, 'table')
    const detail = field(cur, 'detail')
    const parts = [
      constraint ? `constraint=${constraint}` : '',
      table ? `table=${table}` : '',
      detail ? `detail=${scrubPgDetail(detail, field(cur, 'code'))}` : '',
    ].filter(Boolean)
    if (parts.length > 0) lines.push(parts.join(' '))
    try { cur = (cur as { cause?: unknown }).cause } catch { break }
  }
  let stack: string | undefined
  try { stack = err instanceof Error ? err.stack : undefined } catch { stack = undefined }
  if (stack) {
    try { lines.push(scrubErrorStack(stack, err)) } catch { /* the message above is already safe */ }
  }
  return lines.join('\n')
}

function print(level: Level, label: string, err: unknown): void {
  let text: string
  try { text = describeCaughtError(err) } catch { text = '[error text unavailable]' }
  if (level === 'warn') console.warn(label, text)
  else console.error(label, text)
}

/** `console.error(label, err)` for a caught error, without the values the error carries. */
export function logError(label: string, err: unknown): void {
  print('error', label, err)
}

/** `console.warn(label, err)` for a caught error, without the values the error carries. */
export function logWarn(label: string, err: unknown): void {
  print('warn', label, err)
}
