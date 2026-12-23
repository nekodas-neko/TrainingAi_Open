// #4363 choice 3A: whether Energy has anything to work from, or ever had. Unknown is `null`, and
// only two clear answers put the "connect a source" card up.

export type SourceFacts = {
  /** Each is `null` while it is not yet known. */
  ring: boolean | null;
  healthApp: boolean | null;
  strap: boolean | null;
  scale: boolean | null;
};

export function anySourceConnected(facts: SourceFacts): boolean | null {
  const answers = Object.values(facts);
  if (answers.includes(true)) return true;
  return answers.includes(null) ? null : false;
}

type Night = unknown;
type Day = { restingHeartRate?: number | null; hrvMs?: number | null };
type Overview = {
  today?: Day | null;
  recent: readonly Day[];
  measuredLatest?: { window: readonly Day[]; older: Record<string, unknown> } | null;
};

const heart = (day: Day | null | undefined) => day?.restingHeartRate != null || day?.hrvMs != null;

/**
 * Whether a heart or sleep reading has ever arrived, as far as the app can see: the sleep nights,
 * a year of heart figures, and when the ring's feed last spoke. A year the server could not read
 * (`measuredLatest: null`) leaves the answer unknown.
 */
export function everHadReading(history: {
  nights: readonly Night[] | null;
  overview: Overview | null;
  feedLastDataAt: string | null | undefined;
}): boolean | null {
  const { nights, overview, feedLastDataAt } = history;
  if (feedLastDataAt || nights?.length) return true;
  if (overview) {
    const older = overview.measuredLatest?.older ?? {};
    if (
      heart(overview.today) ||
      overview.recent.some(heart) ||
      overview.measuredLatest?.window.some(heart) ||
      'restingHeartRate' in older ||
      'hrvMs' in older
    ) {
      return true;
    }
  }
  return nights && overview && overview.measuredLatest !== null ? false : null;
}
