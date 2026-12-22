/**
 * #4496. The one energy-balance reader of a Coach turn. The food tools and the trend series all read
 * the same per-day `computeEnergyBalance` (about 20 statements, 10 started together), so they share:
 *
 * - a memo, one balance per date for the whole turn, whichever tool asks first;
 * - a cap on the balances one turn may read (`ENERGY_BALANCES_PER_TURN`), answered to the model in words;
 * - one limiter, so however many calls a step makes, at most `ENERGY_IN_FLIGHT` balances run at once.
 *
 * The failed-read rules of #4445 / #4450 hold: a balance that lost a read rejects instead of answering
 * an empty copy, it is logged once, and the entry is dropped the moment it settles, so the next step
 * reads again.
 */
import { errorLog } from '@trainingai/shared/logger'
import type { WorkoutRepository } from '@/lib/data/repository'
import { computeEnergyBalance } from '@/lib/health/energy-balance-service'

/**
 * Balances (one per date) one turn may start. The widest energy trend is `MAX_BURN_DAYS` (14) days, so
 * this fits two different 14-day trends plus a fortnight of day reads with room to spare, and stops a
 * runaway turn at about 1,200 statements instead of thousands.
 */
export const ENERGY_BALANCES_PER_TURN = 60
/**
 * Balances running at once across the whole turn. A balance starts about 10 statements together, so
 * four in flight asks the pool of 10 for about 40 at a time (the pool queues the rest): what one trend
 * call alone already asked, now the ceiling for the whole turn rather than per call.
 */
export const ENERGY_IN_FLIGHT = 4

export type EnergyBalanceResult = Awaited<ReturnType<typeof computeEnergyBalance>>

/** A balance that lost a read. Already logged once by the reader, so a caller need not log it again. */
export class EnergyReadFailed extends Error {
  constructor(message: string, options?: { cause?: unknown }) { super(message, options); this.name = 'EnergyReadFailed' }
}

/** Thrown, never remembered, when a read would pass the turn's cap. `message` is for the model. */
export class EnergyCapReached extends Error {
  constructor(message: string) { super(message); this.name = 'EnergyCapReached' }
}

export interface TurnEnergy {
  /** The date's balance, computed at most once per turn; rejects on a failed read or a reached cap. */
  energyFor: (date: string) => Promise<EnergyBalanceResult>
  /** The sentence for the model when reading these dates would pass the cap, else null. Memo hits are free. */
  capMessage: (dates: readonly string[]) => string | null
  /** Balances this turn may still start. */
  remaining: () => number
}

export function createTurnEnergy(
  repo: WorkoutRepository, userId: string, tz: string,
  opts: { cap?: number; inFlight?: number } = {},
): TurnEnergy {
  const cap = opts.cap ?? ENERGY_BALANCES_PER_TURN
  const maxInFlight = opts.inFlight ?? ENERGY_IN_FLIGHT
  const byDate = new Map<string, Promise<EnergyBalanceResult>>()
  let started = 0
  let running = 0
  const waiting: Array<() => void> = []

  // A finished balance hands its slot straight to the next one waiting. Releasing it first and letting
  // the waiter take it when it resumes left a gap in which a new caller could take the same slot.
  const slot = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= maxInFlight) await new Promise<void>(resolve => waiting.push(resolve))
    else running++
    try { return await work() } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }

  const remaining = () => Math.max(0, cap - started)
  const message = (needed: number) =>
    `This turn may read at most ${cap} days of energy balance and has ${remaining()} left` +
    (needed > 0 ? `; that needs ${needed} not read yet this turn` : '') +
    (remaining() > 0 ? '. Ask for fewer days, or answer from the days already read.' : '. Answer from the days already read.')

  const capMessage = (dates: readonly string[]) => {
    const needed = new Set(dates.filter(d => !byDate.has(d))).size
    return needed > remaining() ? message(needed) : null
  }

  const energyFor = (date: string) => {
    const hit = byDate.get(date)
    if (hit) return hit
    if (started >= cap) return Promise.reject(new EnergyCapReached(message(1)))
    started++
    const failed = new Set<string>()
    const p = slot(() => computeEnergyBalance(repo, userId, tz, date, read => { failed.add(read) })).then(r => {
      if (failed.size > 0) throw new EnergyReadFailed(`energy balance read failed: ${[...failed].join(', ')}`)
      return r
    }, (err: unknown) => {
      throw new EnergyReadFailed(`energy balance read failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    })
    byDate.set(date, p)
    // Logged here, once per failed read, not once per tool that shares it.
    p.then(() => {}, (err: unknown) => {
      errorLog(err, '[coach tools] energy balance read failed')
      if (byDate.get(date) === p) byDate.delete(date)
      // A read that failed gave the turn nothing, so it does not use up the allowance: once the
      // database answers again the turn can still read. What bounds a failing turn is that a trend
      // stops at its first failed day, and the steps a turn has.
      started--
    })
    return p
  }

  return { energyFor, capMessage, remaining }
}
