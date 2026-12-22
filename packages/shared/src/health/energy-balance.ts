// Cross-domain "fuelling vs strength" correlation helpers. We use intake net of
// activity burn (intake - activeCalories) as an energy-balance PROXY and always
// compare it against the user's own window median, so the unmodelled BMR term
// cancels out — this is an association, never a calorie-accounting claim.

export interface EnergyRow {
  date: string
  /** The day's counted intake (`countedIntakeKcal`, #2863), not the raw imported figure. */
  intakeKcal?: number | null
  activeCalories?: number | null
  /** The user marked food logging finished for the day. A half-logged day is not an intake. */
  loggingComplete: boolean
}

/**
 * date -> (counted intake - activeCalories). A day with no active-energy reading, no intake, or
 * food logging not marked complete is skipped, never read as zero: a half-logged day would look
 * like a deficit, and a day with no device reading like a surplus.
 */
export function energyBalanceByDay(rows: EnergyRow[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of rows) {
    if (!r.loggingComplete) continue
    if (r.intakeKcal == null || !(r.intakeKcal > 0)) continue
    if (r.activeCalories == null || !(r.activeCalories > 0)) continue
    out.set(r.date, r.intakeKcal - r.activeCalories)
  }
  return out
}
