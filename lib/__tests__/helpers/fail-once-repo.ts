// Test helper (#4546): wraps the real repository so one named read rejects once (or every time) and
// every other call goes straight through. Nothing else about the repository is replaced.
export type FailPlan = { method: string | null; times: number; hits: number }

export function newFailPlan(): FailPlan {
  return { method: null, times: 0, hits: 0 }
}

/** The next `times` calls of `method` reject with a dropped-connection error; `times: Infinity` keeps failing. */
export function failRead(plan: FailPlan, method: string, times = 1) {
  plan.method = method
  plan.times = times
  plan.hits = 0
}

export function healRead(plan: FailPlan) {
  plan.method = null
  plan.times = 0
}

export function wrapRepo<R extends object>(repo: R, plan: FailPlan): R {
  return new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (plan.method === name && plan.times > 0) {
          plan.times--
          plan.hits++
          return Promise.reject(new Error('connection terminated unexpectedly'))
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
}
