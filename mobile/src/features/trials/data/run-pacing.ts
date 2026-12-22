import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { formatPace } from '@trainingai/shared/health/vdot';
import { median } from '@trainingai/shared/stats';
import { MAX_PACE_SEC_PER_KM } from '@trainingai/shared/validation/plausibility';
import { withheldText } from './group-text';
import { MIN_PACE_SEC_PER_KM, RACE_DAYS, raceRunsSpec } from './race-trial';

/**
 * Run pacing, first half against second half (#4767): for the latest 20 runs of at least 3 km, the pace of each half,
 * the difference, a count of how many were faster in the second half, and the median. It reads the 90 days of runs
 * Race times reads (the list already carries `splits`, the pace of each whole kilometre, and `paceSeries`), so there
 * is no new read. It reads no route geometry, and it never adjusts a pace for hills: the elevation gain of each run
 * is shown beside it as it was saved. It labels no run good or bad.
 *
 * How the halves are cut. From the per-kilometre splits, over the whole kilometres the splits cover (a run of
 * 8.4 km has 8 splits, so the halves are 4 km each and the last 0.4 km is not in either). Each split is the time of
 * one kilometre, so the halfway point falls inside the split that holds it and is interpolated by the fraction of
 * that kilometre before it: with 7 splits the halfway point is 3.5 km, the first half is splits 1 to 3 plus half of
 * split 4, and the second half is the other half of split 4 plus splits 5 to 7. With no splits the same cut is made
 * on the pace series, in moving time (a pause bucket has no distance and is skipped). A run with a split or bucket
 * faster than `MIN_PACE_SEC_PER_KM` (Race times' GPS-glitch limit) is left out and counted, and so is one with
 * neither splits nor a pace series.
 */
export const MIN_PACING_KM = 3;
export const PACING_RUNS = 20;
export const pacingRunsSpec = raceRunsSpec;

type Log = {
  id?: string;
  date: string;
  startTime?: string | null;
  activityType: string;
  distanceKm?: number | null;
  elevationGainM?: number | null;
  splits?: readonly { km: number; paceSec: number }[] | null;
  paceSeries?: readonly { tSec: number; paceSec: number }[] | null;
};

export type Halves = { firstSec: number; secondSec: number };
type Cut = Halves | 'implausible' | null;

/** The halves of a run from its per-kilometre splits: see the note above for where the halfway point falls. */
export function halvesFromSplits(splits: readonly { km: number; paceSec: number }[] | null | undefined): Cut {
  if (!splits || splits.length < MIN_PACING_KM) return null;
  const ordered = [...splits].sort((a, b) => a.km - b.km);
  // Whole kilometres 1, 2, 3 ... with a finite time each; a gap or a bad value means the splits cannot be read.
  if (!ordered.every((s, i) => s.km === i + 1 && Number.isFinite(s.paceSec) && s.paceSec > 0 && s.paceSec < MAX_PACE_SEC_PER_KM)) return null;
  if (ordered.some((s) => s.paceSec < MIN_PACE_SEC_PER_KM)) return 'implausible';
  const half = ordered.length / 2;
  let elapsed = 0;
  let atHalf = 0;
  ordered.forEach((s, i) => {
    // The split covers km i to i + 1 in `paceSec` seconds; the halfway point is `half - i` of the way through it.
    if (half > i && half <= i + 1) atHalf = elapsed + (half - i) * s.paceSec;
    elapsed += s.paceSec;
  });
  return { firstSec: atHalf / half, secondSec: (elapsed - atHalf) / half };
}

/** The same cut from a pace series, in moving time; a bucket paced at the pause value, or at zero, carries no distance. */
export function halvesFromSeries(series: readonly { tSec: number; paceSec: number }[] | null | undefined): Cut {
  if (!series || series.length === 0) return null;
  const buckets: { sec: number; pace: number }[] = [];
  let prev = 0;
  for (const p of [...series].sort((a, b) => a.tSec - b.tSec)) {
    const sec = p.tSec - prev;
    prev = p.tSec;
    if (!Number.isFinite(sec) || sec <= 0 || !Number.isFinite(p.paceSec) || p.paceSec <= 0 || p.paceSec >= MAX_PACE_SEC_PER_KM) continue;
    buckets.push({ sec, pace: p.paceSec });
  }
  const total = buckets.reduce((t, b) => t + b.sec / b.pace, 0);
  if (total < MIN_PACING_KM) return null;
  if (buckets.some((b) => b.pace < MIN_PACE_SEC_PER_KM)) return 'implausible';
  const half = total / 2;
  let km = 0;
  let sec = 0;
  let atHalf: number | null = null;
  for (const b of buckets) {
    const length = b.sec / b.pace;
    if (atHalf === null && km + length >= half) atHalf = sec + (half - km) * b.pace;
    km += length;
    sec += b.sec;
  }
  if (atHalf === null) return null;
  return { firstSec: atHalf / half, secondSec: (sec - atHalf) / half };
}

export type PacedRun = {
  key: string;
  date: string;
  distanceKm: number;
  /** Whole seconds per kilometre. */
  firstSec: number;
  secondSec: number;
  /** Second half less first half: below zero is faster in the second half. */
  diffSec: number;
  elevationGainM: number | null;
  source: 'splits' | 'series';
};

export type RunPacing = {
  /** The latest runs of 3 km or more that were looked at, before any were left out. */
  considered: number;
  runs: PacedRun[];
  implausible: number;
  noPace: number;
  faster: number;
  slower: number;
  same: number;
  fromSplits: number;
};

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function runPacing(logs: readonly Log[], today: string): RunPacing {
  const oldest = shiftDateStr(today, -(RACE_DAYS - 1));
  const candidates = logs
    .flatMap((log, index) => {
      const date = normalizeDateParamIso(log.date);
      if (log.activityType !== 'run' || !date || date > today || date < oldest || !num(log.distanceKm) || log.distanceKm < MIN_PACING_KM) return [];
      return [{ log, date, index }];
    })
    .sort((a, b) => (a.date === b.date ? (b.log.startTime ?? '').localeCompare(a.log.startTime ?? '') || a.index - b.index : a.date < b.date ? 1 : -1))
    .slice(0, PACING_RUNS);
  const out: RunPacing = { considered: candidates.length, runs: [], implausible: 0, noPace: 0, faster: 0, slower: 0, same: 0, fromSplits: 0 };
  for (const { log, date, index } of candidates) {
    let source: PacedRun['source'] = 'splits';
    let cut = halvesFromSplits(log.splits);
    if (cut === null) {
      source = 'series';
      cut = halvesFromSeries(log.paceSeries);
    }
    if (cut === 'implausible') {
      out.implausible += 1;
      continue;
    }
    if (cut === null) {
      out.noPace += 1;
      continue;
    }
    const firstSec = Math.round(cut.firstSec);
    const secondSec = Math.round(cut.secondSec);
    // A half under the glitch limit after rounding is left out as well, whichever source it came from.
    if (firstSec < MIN_PACE_SEC_PER_KM || secondSec < MIN_PACE_SEC_PER_KM) {
      out.implausible += 1;
      continue;
    }
    const diffSec = secondSec - firstSec;
    if (diffSec < 0) out.faster += 1;
    else if (diffSec > 0) out.slower += 1;
    else out.same += 1;
    if (source === 'splits') out.fromSplits += 1;
    out.runs.push({
      key: log.id ?? `${date}-${index}`,
      date,
      distanceKm: log.distanceKm as number,
      firstSec,
      secondSec,
      diffSec,
      elevationGainM: num(log.elevationGainM) && log.elevationGainM >= 0 ? log.elevationGainM : null,
      source,
    });
  }
  return out;
}

/** "12 s/km faster in the second half", "5 s/km slower in the second half", "the same in both halves". */
export function differenceText(diffSec: number): string {
  if (diffSec === 0) return 'the same pace in both halves';
  return `${formatCount(Math.abs(diffSec))} s/km ${diffSec < 0 ? 'faster' : 'slower'} in the second half`;
}

export type Summary = { count: string; lines: string[]; label: string };

/** The count and the medians as they show and as TalkBack reads them; a median needs 5 runs. */
export function summary(r: RunPacing): Summary {
  const n = r.runs.length;
  const count = plural(n, 'run', 'runs');
  const lines = [
    `Faster in the second half: ${r.faster} of ${n}`,
    `Slower in the second half: ${r.slower} of ${n}`,
    ...(r.same > 0 ? [`Same pace in both halves: ${r.same} of ${n}`] : []),
  ];
  if (n >= MIN_GROUP_N) {
    const first = median(r.runs.map((x) => x.firstSec))!;
    const second = median(r.runs.map((x) => x.secondSec))!;
    const diff = median(r.runs.map((x) => x.diffSec))!;
    lines.push(
      `Median first half: ${formatPace(first)} (${count})`,
      `Median second half: ${formatPace(second)} (${count})`,
      `Median difference: ${differenceText(Math.round(diff))} (${count})`,
    );
  } else {
    lines.push(`Medians: ${withheldText(n, 'runs')}`);
  }
  return { count, lines, label: `Your last ${count} of ${MIN_PACING_KM} km or more. ${lines.join('. ')}.` };
}

export type RunLine = { key: string; title: string; lines: string[]; label: string };

/** One run as it shows and as TalkBack reads it: its day and length, the two paces, the difference and the elevation gain. */
export function runLine(run: PacedRun): RunLine {
  const title = `${formatDateDisplay(run.date, 'weekday-date')} · ${formatDistanceKm(run.distanceKm)}`;
  const paces = `First half ${formatPace(run.firstSec)}, second half ${formatPace(run.secondSec)}`;
  const diff = `${differenceText(run.diffSec).replace(/^./, (c) => c.toUpperCase())}`;
  const climb = run.elevationGainM === null ? 'Elevation gain not recorded' : `Elevation gain ${formatCount(run.elevationGainM)} m`;
  return { key: run.key, title, lines: [paces, diff, climb], label: `${title}. ${paces}. ${diff}. ${climb}.` };
}

/** "3 runs left out: a split faster than 2:30/km." and the runs with no pace saved. */
export function leftOutLines(r: RunPacing): string[] {
  const out: string[] = [];
  if (r.implausible > 0) out.push(`${plural(r.implausible, 'run', 'runs')} left out: a pace faster than ${formatPace(MIN_PACE_SEC_PER_KM)}, which a GPS glitch can leave.`);
  if (r.noPace > 0) out.push(`${plural(r.noPace, 'run', 'runs')} left out: no pace saved for each kilometre.`);
  return out;
}

export const PACING_NOTE = `The halves are cut at half of the whole kilometres the run recorded, so a run of 8.4 km is read as 8 km and the last 0.4 km is left out. Each run's pace comes from the kilometre splits it was saved with (or its pace over time where it has none), with any pause taken out. The elevation gain is shown as saved; no pace is adjusted for hills. A median needs at least 5 runs. This describes your runs; it does not rank your runs. Nothing in the app reads it.`;
