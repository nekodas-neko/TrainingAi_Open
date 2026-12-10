// #4500 — one recording repository for the hostile-reply tables.
//
// "Nothing was saved" used to be asserted with `saved: () => 0` or with a guessed list of four write
// method names, which proves nothing about a method nobody guessed. This wraps the repository a route
// test already stubs in a `Proxy` that records EVERY method the route calls and sorts each one into:
//
//   - a read, only if the route's test names it in `reads` (an explicit list, per route);
//   - the one allowed write, `insertAiCallLog` (the log row a failure must leave);
//   - a write: anything else, including a method the stub does not have. A new write cannot hide by
//     being unknown to the test, and a prefix such as `get*` or `list*` is not trusted to mean "read".
//
// `writes()` is what the tables compare: it must be empty after a hostile reply. Calling a method the
// stub does not define still records it first, then throws, so a write the route makes in its catch
// is seen even if the route swallows the error.
export const LOG_METHOD = 'insertAiCallLog'

export interface RecordingRepository<R extends object> {
  /** Hand this to `getRepository`. */
  repo: R
  /** Every method called since the last reset, in order. */
  calls(): string[]
  /** The calls that are neither a named read nor the log row. */
  writes(): string[]
  reset(): void
}

export function recordingRepository<R extends object>(base: () => R, reads: readonly string[]): RecordingRepository<R> {
  const calls: string[] = []
  const repo = new Proxy({} as R, {
    get(_target, name) {
      // A repository is returned from async functions; it must not look like a thenable.
      if (typeof name !== 'string' || name === 'then') return undefined
      return (...args: unknown[]) => {
        calls.push(name)
        const stub = base() as Record<string, unknown>
        const impl = stub[name]
        if (typeof impl !== 'function') throw new Error(`recording repository: ${name}() is not stubbed in this test`)
        return impl.apply(stub, args)
      }
    },
  })
  return {
    repo,
    calls: () => [...calls],
    writes: () => calls.filter(n => n !== LOG_METHOD && !reads.includes(n)),
    reset: () => { calls.length = 0 },
  }
}
