import { formatDateDisplay, formatTime12h } from '@trainingai/shared/date-utils';
import { metricValue } from '../../health/data/models';
import { formatDuration } from '../../../shared/hooks/format-duration';
import type { FitnessTest } from './cardio-view';

/** A stored "HH:MM" start or end time in the app's one clock form ("8:30 am"); blank when absent. */
export function clockLabel(hhmm: string | null | undefined): string {
  return hhmm && /^\d{1,2}:\d{2}$/.test(hhmm) ? formatTime12h(hhmm) : '';
}

/** Units of the two baseline figures (#4346). */
export const VO2_UNIT = 'mL/kg/min';
export const HRR_UNIT = 'bpm';

/** One saved baseline result as label/value rows, in the app's date, unit and duration forms. */
export function baselineResultRows(row: FitnessTest, vo2: boolean) {
  return [
    { label: 'Date', value: formatDateDisplay(row.date, 'short') },
    {
      label: vo2 ? 'VO₂max' : 'HRR',
      value: metricValue(vo2 ? row.vo2maxEst : row.hrr1Bpm, vo2 ? VO2_UNIT : HRR_UNIT, vo2 ? 1 : 0),
    },
    { label: 'Distance', value: metricValue(row.distanceM, 'm') },
    {
      label: 'Duration',
      value: row.durationSec == null ? '—' : `${formatDuration(row.durationSec)} min`,
    },
  ];
}

/** A heart tile's figure and its change since the previous period, both with the unit. */
export function heartTileFigure(value: number | null | undefined, delta: number | null | undefined) {
  return {
    value: value == null ? null : `${value} bpm`,
    caption: delta ? `${delta > 0 ? '+' : ''}${delta} bpm` : undefined,
  };
}

const SEGMENT_KIND_LABELS: Record<string, string> = {
  warmup: 'Warm-up',
  slow: 'Slow',
  fast: 'Fast',
  cooldown: 'Cool-down',
};

/** A walk block's kind as a person reads it ("warmup" is "Warm-up"). */
export function segmentKindLabel(kind: string): string {
  return SEGMENT_KIND_LABELS[kind] ?? kind;
}

/** The active-walk heading: "Fast · set 2/6", or just "Warm-up" when the block has no set number. */
export function segmentHeading(
  segment: { kind: string; setNumber?: number | null },
  totalSets: number,
): string {
  const kind = segmentKindLabel(segment.kind);
  return segment.setNumber ? `${kind} · set ${segment.setNumber}/${totalSets}` : kind;
}
