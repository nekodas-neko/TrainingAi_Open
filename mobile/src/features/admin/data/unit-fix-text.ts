import { formatLoadKg } from '@trainingai/shared/format/units';

/** A weight in the unit-fix preview: `80 kg`, `71.25 kg`, a dash when there is none. */
export const fmtKg = (n: number | null | undefined, opts?: { unit?: boolean }): string =>
  typeof n === 'number' && Number.isFinite(n) ? formatLoadKg(n, opts) : '—';

/** One set's change, `80→100 kg×5`. */
export const setChange = (s: { oldWeightKg: number; newWeightKg: number; reps: number }): string =>
  `${formatLoadKg(s.oldWeightKg, { unit: false })}→${formatLoadKg(s.newWeightKg)}×${s.reps}`;
