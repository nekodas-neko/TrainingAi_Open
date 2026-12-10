// The one way a route says which of its reads it lost (#4547, after #4515, #4524, #4535).
//
// A read that fails once and is answered with its empty value used to give a lower figure that
// looked settled. The route now runs each such read through `reads.settle(name, read, empty)`:
// the read still answers its empty value, but the name is remembered, and the route puts
// `...reads.mark()` on its answer. The list is sorted and de-duplicated, and the key is absent
// when nothing failed, so an unmarked answer is byte-for-byte what it was. Names are short plain
// words ("steps", "treadmill steps"), never a table or function name.
//
// A read that legitimately returns nothing resolves; it is never named.

export interface LostReads {
  /** Await `read`; if it rejects, remember `name` and answer `empty`. */
  settle<T>(name: string, read: PromiseLike<T> | (() => PromiseLike<T>), empty: T): Promise<T>
  /** Remember a loss found some other way (a collaborator's `onDegraded` callback). */
  lost(name: string): void
  /** The sorted, de-duplicated names, or `undefined` when nothing failed. */
  names(): string[] | undefined
  /** Spread into the answer: `{ degraded: [...] }` when a read failed, else `{}`. */
  mark(): { degraded?: string[] }
}

export function lostReads(): LostReads {
  const failed = new Set<string>()
  const names = () => (failed.size > 0 ? [...failed].sort() : undefined)
  return {
    settle: async (name, read, empty) => {
      try {
        return await (typeof read === 'function' ? read() : read)
      } catch {
        failed.add(name)
        return empty
      }
    },
    lost: name => { failed.add(name) },
    names,
    mark: () => {
      const list = names()
      return list ? { degraded: list } : {}
    },
  }
}

/**
 * The answer for a route whose lost read cannot be left as a mark: a retryable 503 in the shape the
 * sibling refusals use (`{ error, busy: true }`). `run-type-stats` answers a record of objects to the
 * installed phone, so a top-level `degraded` key would make its parse throw; a refusal is the one
 * answer that phone already treats as "try again".
 */
export function unreadResponse(error: string, names?: string[]): Response {
  return Response.json(
    { error, busy: true, ...(names ? { degraded: names } : {}) },
    { status: 503, headers: { 'Cache-Control': 'private, no-store', 'Retry-After': '5' } },
  )
}
