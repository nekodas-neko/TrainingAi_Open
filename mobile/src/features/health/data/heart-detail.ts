// The heart-rate detail's "Today so far" block. Home's heart chip shows the resting reading before
// the live one, so the screen it opens has to show that same resting figure (#4345).

type HeartReadings = {
  restingHr?: number | null;
  restingHrLastNight?: number | null;
  hrCurrent?: number | null;
  hrMin?: number | null;
  hrAvg?: number | null;
  hrMax?: number | null;
};

/** The resting figure Home's chip shows: last night's, else the day's. Never the live reading. */
export function restingHeartRate(data: HeartReadings | null | undefined): number | null {
  return data?.restingHrLastNight ?? data?.restingHr ?? null;
}

export const HEART_NO_READINGS_TEXT = 'No heart-rate readings yet today';

/** The tiles in order, plus one muted line when no live reading has arrived today. */
export function heartDetailTiles(data: HeartReadings | null | undefined): {
  tiles: { label: string; value: number | null }[];
  gapText: string | null;
} {
  const live = [data?.hrCurrent, data?.hrMin, data?.hrAvg, data?.hrMax];
  const resting = restingHeartRate(data);
  return {
    tiles: [
      ...(resting != null ? [{ label: 'Resting', value: resting }] : []),
      { label: 'Current', value: data?.hrCurrent ?? null },
      { label: 'Min', value: data?.hrMin ?? null },
      { label: 'Average', value: data?.hrAvg ?? null },
      { label: 'Max', value: data?.hrMax ?? null },
    ],
    gapText: live.every((v) => v == null) && data ? HEART_NO_READINGS_TEXT : null,
  };
}
