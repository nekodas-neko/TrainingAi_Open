/** The partners of an exercise in its program's superset group (same `supersetGroup`, other ids), in session order. */
export function supersetPartners<T extends { id: string; name: string; supersetGroup?: number | null }>(
  exercise: T,
  all: readonly T[],
): string[] {
  if (exercise.supersetGroup == null) return [];
  return all.filter((x) => x.id !== exercise.id && x.supersetGroup === exercise.supersetGroup).map((x) => x.name);
}

/** The superset badge: "Superset" alone, else "Superset with A", "A and B", "A, B and C". */
export function supersetBadgeLabel(partners: readonly string[]): string {
  if (partners.length === 0) return 'Superset';
  if (partners.length === 1) return `Superset with ${partners[0]}`;
  return `Superset with ${partners.slice(0, -1).join(', ')} and ${partners[partners.length - 1]}`;
}
