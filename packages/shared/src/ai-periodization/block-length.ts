import type { PeriodizationPhase } from '@trainingai/shared/types/ai-periodization'

// #5365: how long one block runs, in weeks, and how those weeks are shared between its phases.

/** The shortest gives each of the four phases a week; the longest is the built-in windows, 6/5/2/1. */
export const BLOCK_WEEKS_MIN = 4
export const BLOCK_WEEKS_MAX = 14

/**
 * An AI-planned block of `weeks` training weeks, by phase (owner, 1 Jan 2027). The deload is 1 week. The peak
 * is 1 week in a block under 10 weeks, else 2. The rest is halved between build and intensify, and an odd
 * week goes to build. It gives 4/3/2/1 at 10 weeks and the built-in 6/5/2/1 at 14. Null for no length, or one
 * outside the limits: the caller falls back.
 */
export function blockPhaseWeeks(
  weeks: number | null | undefined,
): Record<Exclude<PeriodizationPhase, 'baseline'>, number> | null {
  if (weeks == null || !Number.isInteger(weeks) || weeks < BLOCK_WEEKS_MIN || weeks > BLOCK_WEEKS_MAX) return null
  const deload = 1
  const realisation = weeks < 10 ? 1 : 2
  const rest = weeks - deload - realisation
  const accumulation = Math.ceil(rest / 2)
  return { accumulation, intensification: rest - accumulation, realisation, deload }
}

/**
 * A phase set's cycles fitted to a program of `total` cycles (#5366), in the order given. Deload, testing and
 * baseline keep their own length; the others keep their proportions, each at least 1. A phase of 0 stays 0.
 * When `total` is too short for that, every phase is as short as it can be and the sum is over `total`.
 */
export function fitPhaseCycles(
  phases: ReadonlyArray<{ durationCycles: number; phaseType?: string | null }>,
  total: number,
): number[] {
  const fitted = phases.map(p => p.durationCycles)
  const moving = phases.flatMap((p, i) =>
    p.durationCycles > 0 && p.phaseType !== 'deload' && p.phaseType !== 'testing' && p.phaseType !== 'baseline' ? [i] : [])
  const was = moving.reduce((sum, i) => sum + fitted[i]!, 0)
  if (was === 0) return fitted
  const target = Math.max(moving.length, total - (fitted.reduce((sum, n) => sum + n, 0) - was))
  const shares = moving.map(i => ({ i, exact: (fitted[i]! * target) / was }))
  for (const { i, exact } of shares) fitted[i] = Math.max(1, Math.floor(exact))
  let left = target - moving.reduce((sum, i) => sum + fitted[i]!, 0)
  // The weeks lost to rounding go to the phases that lost most, earliest first.
  const byLoss = [...shares].sort((a, b) => (b.exact - fitted[b.i]!) - (a.exact - fitted[a.i]!) || a.i - b.i)
  for (let n = 0; left > 0; n++, left--) fitted[byLoss[n % byLoss.length]!.i]!++
  // Raising a short phase to 1 can overshoot: take it back from the longest.
  for (; left < 0; left++) {
    const longest = moving.reduce((a, b) => (fitted[b]! > fitted[a]! ? b : a))
    fitted[longest]!--
  }
  return fitted
}
