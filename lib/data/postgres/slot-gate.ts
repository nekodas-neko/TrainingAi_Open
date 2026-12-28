/**
 * At most `max()` pieces of work at once in this process; the rest wait in memory, holding nothing.
 * For work that keeps one pool connection while it needs more: take the slot before connecting.
 */
export function createSlotGate(max: () => number) {
  let holders = 0
  const waiting: Array<() => void> = []
  return {
    async run<T>(work: () => Promise<T>): Promise<T> {
      if (holders < max()) holders++
      // A release hands its slot straight to the next waiter, so `holders` stays as it is.
      else await new Promise<void>(resolve => waiting.push(resolve))
      try {
        return await work()
      } finally {
        const next = waiting.shift()
        if (next) next()
        else holders--
      }
    },
    occupancy: () => ({ holders, waiting: waiting.length }),
  }
}
