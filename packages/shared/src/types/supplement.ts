/** How much of a substance, as a number the app can do arithmetic on. */
export interface SupplementDose {
  /** Null when the supplement has only a free-text dose, which is every row that predates BF-3. */
  amount: number | null
  unit: string | null
  /** The definition's free-text `dose` as it read at the time. The snapshot that makes a titration
   *  survive a dose change even for a supplement nobody ever entered as a number. */
  doseText: string | null
  /**
   * WHEN it was taken (OR-102a). Null on every row predating the column, and never invented — a
   * defaulted midnight would manufacture data for the one analysis the timestamp exists to enable.
   */
  takenAt?: string | null
  /**
   * The RECONSTITUTION as it was when this was logged (OR-102a), so a historical dose in syringe
   * units keeps meaning what it meant. Mix the next vial at a different water volume and the same
   * milligrams become a different number of units; without these three, a past "15 units" silently
   * starts reading wrong.
   *
   * All three or none: `frozenReconstitution()` returns null unless every one is present, because
   * falling back to the current vial is exactly the rewrite this prevents.
   */
  vialStrengthMg?: number | null
  vialWaterMl?: number | null
  vialUnitsPerMl?: number | null
}

/**
 * One reconstituted vial (OR-102a).
 *
 * Concentration is NOT a field: it is `strengthMg / waterMl`, derived by
 * `@trainingai/shared/health/vial-dose`. A stored concentration is a third number that can
 * disagree with the two it came from.
 */
export interface SupplementVial {
  id: string
  userId: string
  supplementId: string
  strengthMg: number
  waterMl: number
  /** Marks per millilitre on the barrel — 100 for a U-100. Stored because a different barrel is a
   *  real possibility, and assuming one is a wrong dose. */
  syringeUnitsPerMl: number
  openedOn: string
  createdAt: string
}

export interface Supplement {
  id: string
  userId: string
  name: string
  /** Free text ("2 mg", "1 scoop"). Still the display fallback; `defaultAmount`/`unit` are the
   *  structured form a log stamps and a correlation can use. */
  dose: string | null
  /** Optional on the TYPE, always set by the server mapper. Optional so the Lane B call sites that
   *  build a Supplement literal keep compiling until that lane adds the fields to its own UI —
   *  making them required would edit five files another session owns for no behavioural gain. */
  defaultAmount?: number | null
  unit?: string | null
  /**
   * The presence window (BF-69). A date OUTSIDE it is a TRUE ZERO; a date INSIDE it with no
   * contribution is UNKNOWN and must be excluded from an aggregate, never coerced to 0.
   *
   * Optional on the type for the same reason as `defaultAmount` above — the Lane B call sites that
   * build a `Supplement` literal keep compiling until that lane adds the fields to its own UI.
   */
  startedOn?: string | null
  stoppedOn?: string | null
  /** "Ask me when logging" — the variable-dose flag, for a substance on a titration schedule. */
  dosePrompt?: boolean
  reminderEnabled: boolean
  reminderTime: string | null  // "HH:MM" 24h
  sortOrder: number
  active: boolean
  createdAt: string
}

/** The day's exposure to one substance, summed from its live contributions (BF-69). */
export interface SupplementDayAmount {
  /** Null when no contribution on the day carried a number — a tick means "taken", not "took none
   *  of it", and 0 would be the "unknown coerced to zero" mistake one level down. */
  amount: number | null
  /** The unit the amount is in, or null. Contributions of one substance are recorded in one unit in
   *  practice; a mixed-unit day would need converting, which is not this stage — so it is REFUSED
   *  rather than guessed (RV-59). See `mixedUnits`. */
  unit: string | null
  /**
   * RV-59 — the day carried contributions in more than one unit, so no total is reported.
   *
   * `summariseSupplementDay` used to add the numbers regardless and label the sum with whichever
   * unit the loop saw first, so `1 mg + 2 g` reported `3 mg` or `3 g` depending only on row order.
   * Converting is not possible in general: `unit` is free text and the vocabulary in use includes
   * `ml` and "1 scoop" alongside `mg`/`mcg`, which have no conversion to a mass.
   *
   * When this is true, `amount` and `unit` are both null. **That is the second reason `amount` can
   * be null**, and this field is what tells the two apart — the other is "no contribution carried a
   * number at all", which is a tick meaning "taken", not "took none of it".
   *
   * Optional so that adding it did not change any existing constructor's type.
   */
  mixedUnits?: boolean
  /** How many separate acts of taking it the amount came from. A day with two is not a bug. */
  contributions: number
}

export interface SupplementWithStatus extends Supplement {
  /** BF-69 — the checked state of the supplements page's tick, so this tracks the MANUAL
   *  contribution specifically rather than "was it taken today". A meal's dose turning it on would
   *  leave a control that refuses to turn off; `loggedAmount` is what answers the day-level
   *  question. */
  loggedToday: boolean
  /** What today's log recorded, when there is one — NOT the definition's current dose. The
   *  difference is the whole point of BF-3: a screen reading the definition shows what you would
   *  take now, and a log has to show what you actually took. */
  loggedDose?: SupplementDose | null
  /**
   * BF-69 — the day's TOTAL across every live contribution, which `loggedDose` cannot be once a
   * second writer exists. Present whenever the day has any contribution at all; its own `amount`
   * is null when none of them carried a number.
   */
  loggedAmount?: SupplementDayAmount | null
}

/** One live contribution to a supplement's day, as the by-date read reports it. */
export interface SupplementDayContributionRow {
  /** The `supplement_logs` row id. */
  id: string
  amount: number | null
  unit: string | null
  doseText: string | null
  takenAt: Date | null
  /** The `food_logs` row a food-derived contribution came from; always null on the manual one. */
  sourceRef: string | null
}

/** One supplement log row as the readback route sends it, a tombstone (`deletedAt` set) included (#4339). */
export interface SupplementLogReadbackRow {
  id: string
  supplementId: string
  logDate: string
  source: string | null
  amount: number | null
  unit: string | null
  doseText: string | null
  deletedAt: string | null
}

/**
 * One supplement on one local date, with the manual tick kept apart from food-derived doses.
 *
 * `manual` is exactly what the supplements page's tick writes and removes, so a native client that
 * unticks a dose verifies it by `manual === null` — a meal's dose still on the day is in
 * `foodDerived` and `total`, and is not a deleted tick.
 */
export interface SupplementDayLog {
  supplementId: string
  /** The local date asked for, `YYYY-MM-DD`. */
  date: string
  /** True when the supplement definition itself has been deleted (its tombstone is `deleted_at`). */
  supplementDeleted: boolean
  manual: SupplementDayContributionRow | null
  foodDerived: SupplementDayContributionRow[]
  /** Summed across every live contribution; null when the day has none. */
  total: SupplementDayAmount | null
}
