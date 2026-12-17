import { formatBpm } from '@trainingai/shared/format/units';
import { plural } from '@trainingai/shared/format/plural';
import { maxHrSourceNote } from '@trainingai/shared/health/hr-source-copy';
import { RESTING_HR_WINDOW_DAYS } from '@trainingai/shared/health/resting-hr-mean';
import { DEFAULT_RESTING_HR } from '@trainingai/shared/health/hr-zones';
import { hrProfileSpec } from '../../health/data/models';
import { spokenCard } from './spoken';

/**
 * Zone anchors, explained (#4865): the maximum and resting heart rate the zones hang on, with where each came from. It
 * only words what the heart-rate profile read already says (the read the zone cards use), and it recomputes nothing:
 * the numbers, the source, the "reliable" mark and the count of readings set aside are the server's. Read-only; nothing
 * on the page changes an anchor, and it names no other number to use.
 */
export const anchorsSpec = hrProfileSpec;

type Profile = NonNullable<ReturnType<typeof anchorsSpec.schema.parse>>;

export type AnchorRow = { key: string; title: string; text: string; label: string };

const row = (key: string, title: string, ...parts: (string | null)[]): AnchorRow => ({
  key,
  title,
  text: parts.filter((p): p is string => !!p).join(' '),
  label: `${title}. ${spokenCard(...parts)}`,
});

const bpm = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? formatBpm(value) : null);

/** Where the readings were looked at; the profile card says the same. */
const OBSERVED_NOTE = 'in the last 90 days';

/** One row per anchor, in the order the zones use them. A value the profile did not send says it is not available. */
export function anchorRows(profile: Profile): AnchorRow[] {
  const source = maxHrSourceNote(profile.workingMaxSource as Parameters<typeof maxHrSourceNote>[0]);
  const maxValue = profile.workingMax ?? profile.maxHr;
  const max = bpm(maxValue);
  const observed = profile.observed;
  const recorded = bpm(observed.max);
  const age = bpm(profile.estimatedMax);
  const resting = bpm(profile.restingHr);
  const rejected = observed.outOfBandRejected;
  return [
    row('max', 'Max heart rate', max ? `${max}, ${source.label}.` : 'Not available.', max && source.detail ? source.detail : null),
    row(
      'recorded',
      'Highest repeated reading',
      recorded ? `${recorded} ${OBSERVED_NOTE}.` : `None yet ${OBSERVED_NOTE}.`,
      recorded ? (observed.isReliable ? 'It is marked reliable.' : 'It is not marked reliable yet.') : null,
      // The profile's own source says which max the zones use; nothing is recomputed here.
      recorded && observed.isReliable && max && observed.max !== maxValue ? `The zones use the max above (${source.label}), not this reading.` : null,
    ),
    row('age', 'Age estimate', age ? `${age}, worked out from your age.` : 'Not available.'),
    row(
      'resting',
      'Resting heart rate',
      resting ? `${resting}.` : 'Not available.',
      `It is the average of your last ${RESTING_HR_WINDOW_DAYS} days of readings. With none, ${DEFAULT_RESTING_HR} bpm is assumed; this read does not say which.`,
    ),
    row(
      'rejected',
      'Readings set aside',
      rejected === null || !Number.isFinite(rejected)
        ? 'Not available.'
        : rejected > 0
          ? `${plural(rejected, 'reading', 'readings')} set aside as out of range ${OBSERVED_NOTE}.`
          : `None set aside ${OBSERVED_NOTE}.`,
    ),
  ];
}

export const ANCHORS_NOTE =
  'Every figure here is what your heart-rate profile reports, in plain words. Nothing on this page changes it, and nothing in the app reads this page.';
