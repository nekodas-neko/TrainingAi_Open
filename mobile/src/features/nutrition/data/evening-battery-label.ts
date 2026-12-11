import { isMarked } from '../../../core/sync/marked-answer.ts';

export type EveningBatteryLabel = 'Charged' | 'Good' | 'Low' | 'Drained';

/**
 * The Body Battery label the evening check-in may seed "how tired are you" from (#4580). A marked
 * answer was built while a read failed, so its label can be a band too low or too high; seeded from
 * it, that guess becomes a saved number if the person does not change it. A marked answer, or one
 * with no data, seeds nothing: the scale starts neutral.
 */
export function eveningBatteryLabel(
  battery: { hasData?: boolean; label?: string; degraded?: unknown } | null | undefined,
): EveningBatteryLabel | null {
  if (!battery?.hasData || isMarked(battery)) return null;
  return battery.label as EveningBatteryLabel;
}
