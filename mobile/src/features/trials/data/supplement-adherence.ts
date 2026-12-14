import { z } from 'zod';
import { normalizeDateParamIso, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { summariseSupplementDay } from '@trainingai/shared/nutrition/supplement-day-totals';

/**
 * Supplement adherence (#4734): one supplement over the last 30 local days, each day taken, missed or not
 * scheduled. "Taken" is the app's own day rule, `summariseSupplementDay`: any live dose that day counts,
 * whether the person ticked it or a meal carried it. "Not scheduled" is the supplement's own window (its
 * `startedOn` and `stoppedOn`); one with no start date counts from the day it was added, and failing
 * that from its first logged dose, so a supplement added in the window is never marked missed before it
 * existed. Today is left out, still being lived. A missed day is a plain fact, never a judgement.
 */
export const GRID_DAYS = 30;

/** The 30 days ending yesterday, oldest first. */
export const gridDates = (today: string): string[] =>
  Array.from({ length: GRID_DAYS }, (_, i) => shiftDateStr(today, -(GRID_DAYS - i)));

/**
 * `/api/supplements/[id]/log/range`: one supplement's dose rows for the window, deleted ones included
 * (the readback the sync uses). Never saved on the phone (`cache` is off): read for the screen, held in memory.
 */
export const supplementLogRangeSpec = (id: string, today: string) => {
  const dates = gridDates(today);
  return {
    path: `/api/supplements/${z.uuid().parse(id)}/log/range`,
    query: { from: dates[0], to: dates[dates.length - 1] },
    ttl: 60_000,
    cache: () => false,
    schema: z.object({
      logs: z.array(
        z
          .object({
            supplementId: z.string(),
            logDate: z.string(),
            source: z.string().nullish(),
            amount: z.number().finite().nullish(),
            unit: z.string().nullish(),
            doseText: z.string().nullish(),
            deletedAt: z.string().nullish(),
          })
          .passthrough(),
      ),
    }),
  };
};
export type SupplementLogRow = z.infer<ReturnType<typeof supplementLogRangeSpec>['schema']>['logs'][number];

export type SupplementDef = {
  id: string;
  name: string;
  startedOn?: string | null;
  stoppedOn?: string | null;
  active?: boolean;
  /** The server's creation time, which the list carries beyond what the app's own schema names. */
  createdAt?: unknown;
};

export type DayState = 'taken' | 'missed' | 'none';
export type Cell = { date: string; state: DayState };
export type Adherence = {
  cells: Cell[];
  /** Days the supplement was scheduled, within the 30. */
  scheduled: number;
  taken: number;
};

const day = (value: string | null | undefined): string | null => (value ? normalizeDateParamIso(value) : null);
const createdDay = (createdAt: unknown, timezone: string | undefined): string | null => {
  if (typeof createdAt !== 'string') return null;
  const at = new Date(createdAt);
  return Number.isNaN(at.getTime()) ? null : toAestDay(at, timezone);
};

/** The first day the supplement counts from: its own start, else the day it was added, else its first dose in the window. */
export function scheduledFrom(def: SupplementDef, takenDates: readonly string[], timezone: string | undefined): string | null {
  return day(def.startedOn) ?? createdDay(def.createdAt, timezone) ?? ([...takenDates].sort()[0] ?? null);
}

export function adherence(
  def: SupplementDef,
  rows: readonly SupplementLogRow[],
  today: string,
  timezone: string | undefined,
): Adherence {
  const byDate = new Map<string, SupplementLogRow[]>();
  for (const row of rows) {
    const date = normalizeDateParamIso(row.logDate);
    if (!date || row.supplementId !== def.id) continue;
    byDate.set(date, [...(byDate.get(date) ?? []), row]);
  }
  const takenDates = [...byDate.keys()].filter((date) => summariseSupplementDay(byDate.get(date)!).has(def.id));
  const from = scheduledFrom(def, takenDates, timezone);
  const to = day(def.stoppedOn);
  const cells = gridDates(today).map<Cell>((date) => {
    if (takenDates.includes(date)) return { date, state: 'taken' };
    const scheduled = (from === null || date >= from) && (to === null || date <= to);
    return { date, state: scheduled ? 'missed' : 'none' };
  });
  const taken = cells.filter((c) => c.state === 'taken').length;
  const scheduled = cells.filter((c) => c.state !== 'none').length;
  return { cells, scheduled, taken };
}

/** "taken 26 of 30 days"; with fewer scheduled days, "taken 6 of 9 scheduled days"; "not scheduled in this window" with none. */
export function countLine(a: Adherence): string {
  if (a.scheduled === 0) return 'Not scheduled in these 30 days.';
  return `Taken ${a.taken} of ${a.scheduled === GRID_DAYS ? `${GRID_DAYS} days` : plural(a.scheduled, 'scheduled day', 'scheduled days')}.`;
}

const STATE_WORD: Record<DayState, string> = { taken: 'taken', missed: 'missed', none: 'not scheduled' };
export const stateWord = (state: DayState) => STATE_WORD[state];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayMonth = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

/** "9 December", "3 to 5 December", or across a month "30 November to 2 December". */
export function runText(from: string, to: string): string {
  if (from === to) return dayMonth(from);
  const sameMonth = from.slice(5, 7) === to.slice(5, 7);
  return `${sameMonth ? Number(from.slice(8, 10)) : dayMonth(from)} to ${dayMonth(to)}`;
}

/** Runs of consecutive cells in one state, oldest first. */
export function runsOf(cells: readonly Cell[], state: DayState): { from: string; to: string }[] {
  const runs: { from: string; to: string }[] = [];
  cells.forEach((cell, i) => {
    if (cell.state !== state) return;
    const last = runs[runs.length - 1];
    if (last && cells[i - 1]?.state === state) last.to = cell.date;
    else runs.push({ from: cell.date, to: cell.date });
  });
  return runs;
}

const joinAnd = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/**
 * The whole grid read once for TalkBack: the count, then the days missed as compact runs, then the days not
 * scheduled ("before 4 December" when the supplement began inside the window, "from 20 December" when it stopped).
 */
export function gridLabel(name: string, a: Adherence): string {
  const parts = [`${name}.`, countLine(a)];
  if (a.scheduled === 0) return parts.join(' ');
  const missed = runsOf(a.cells, 'missed');
  if (missed.length > 0) parts.push(`Missed ${joinAnd(missed.map((r) => runText(r.from, r.to)))}.`);
  const first = a.cells[0]?.date;
  const last = a.cells[a.cells.length - 1]?.date;
  const none = runsOf(a.cells, 'none').map((r) => {
    if (r.from === first) return `before ${dayMonth(shiftDateStr(r.to, 1))}`;
    if (r.to === last) return `from ${dayMonth(r.from)}`;
    return runText(r.from, r.to);
  });
  if (none.length > 0) parts.push(`Not scheduled ${joinAnd(none)}.`);
  return parts.join(' ');
}

/** The supplements to show: the ones in use, in the app's own order. */
export function listed<T extends SupplementDef & { sortOrder?: number }>(defs: readonly T[]): T[] {
  return defs.filter((d) => d.active !== false).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}
