import { injuryAreaKey, normalizeInjuryArea } from '@trainingai/shared/injury-area';

/**
 * The muscle map's colours: each recovery muscle recovered or recovering, and each active injury
 * painted over it. An injury and a recovery muscle are one area by the shared injury-area key (#4426):
 * surrounding whitespace and case do not make "Upper  Back " a different area from "upper back".
 */
export function muscleStatusAssignments(
  recoveryMuscles: { muscle: string; hoursAgo: number | null }[],
  active: { muscleName: string }[],
) {
  return [
    ...recoveryMuscles
      .filter(
        (row) => !active.some((injury) => injuryAreaKey(injury.muscleName) === injuryAreaKey(row.muscle)),
      )
      .map((row) => ({
        muscle: row.muscle,
        role: row.hoursAgo !== null && row.hoursAgo < 48 ? ('secondary' as const) : ('main' as const),
      })),
    ...active.map((injury) => ({ muscle: normalizeInjuryArea(injury.muscleName), role: 'injured' as const })),
  ];
}
