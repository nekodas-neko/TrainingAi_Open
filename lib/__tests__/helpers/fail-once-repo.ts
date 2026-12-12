// Test helper (#4546): wraps the real repository so one named read rejects once (or every time) and
// every other call goes straight through. Nothing else about the repository is replaced.
export type FailPlan = { method: string | null; times: number; hits: number; skip?: number; within?: string | null }

/** After letting `skip` calls through, the next `times` calls of `method` reject with a dropped-connection error; `times: Infinity` keeps failing. */
export function failRead(plan: FailPlan, method: string, times = 1, skip = 0, within: string | null = null) {
  plan.method = method
  // Only a call made from a function of this name counts (the read is also made by code the test is not about).
  plan.within = within
  plan.times = times
  plan.hits = 0
  plan.skip = skip
}

export function healRead(plan: FailPlan) {
  plan.method = null
  plan.times = 0
  plan.skip = 0
  plan.within = null
}

export function wrapRepo<R extends object>(repo: R, plan: FailPlan): R {
  return new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (plan.method === name && plan.within && !(new Error().stack ?? '').includes(plan.within)) {
          return (value as (...a: unknown[]) => unknown).apply(target, args)
        }
        if (plan.method === name && plan.skip && plan.skip > 0) {
          // Let this many calls of the read through first (to reach a later call of the same read).
          plan.skip--
        } else if (plan.method === name && plan.times > 0) {
          plan.times--
          plan.hits++
          return Promise.reject(new Error('connection terminated unexpectedly'))
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
}
