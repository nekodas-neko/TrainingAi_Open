/**
 * #5372. The phases the program builder lists and sets the lengths of: a set's phases in order, without
 * Accessory. The lengths it sends back are numbered by place in THIS list, not by stored position, which
 * differs once a set has Accessory anywhere but last. The server that makes the list and both copies made
 * on save read it here.
 */
type Placed = { position: number; phaseType: string }

export function builderPhases<T extends Placed>(phases: readonly T[]): T[] {
  return phases.filter(p => p.phaseType !== 'accessory').sort((a, b) => a.position - b.position)
}

/** Each phase's cycles with the builder's lengths put in. `lengths` is keyed by place in `builderPhases`. */
export function withBuilderLengths<T extends Placed & { durationCycles: number }>(
  phases: readonly T[], lengths: Readonly<Record<string, number>>,
): T[] {
  const placeOf = new Map(builderPhases(phases).map((p, place) => [p, place]))
  return phases.map(p => ({ ...p, durationCycles: lengths[String(placeOf.get(p))] ?? p.durationCycles }))
}
