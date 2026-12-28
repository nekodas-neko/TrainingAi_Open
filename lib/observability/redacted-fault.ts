/**
 * A fault for `error_events` carrying its class and database code alone. Its message is left behind
 * because it can quote what was sent: the assistant link records neither the key, the question asked
 * nor the answer (#5019).
 */
export function redactedFault(label: string, err: unknown): Error {
  const thrown = err instanceof Error ? err : null
  const code = (thrown as { code?: unknown } | null)?.code ?? (thrown?.cause as { code?: unknown } | undefined)?.code
  const known = typeof code === 'string' && /^[A-Z0-9_]{1,30}$/.test(code) ? ` ${code}` : ''
  return new Error(`${label}: ${thrown?.constructor.name ?? 'non-error'}${known}`)
}
