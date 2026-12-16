import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { earlyDeloadWeekDays, getCurrentPhase, isDeloadActive } from '@trainingai/shared/phase-engine';
import type { ProgramPhase } from '@trainingai/shared/types/program';
import type { LiftingSession } from './shared-reads';

/**
 * Deload preview (#4821): for the active program on automatic phases, the next 8 weeks laid out from the program's own
 * phases at the pace the person has actually trained. It is the program read forward, not a suggestion, and it sets and
 * triggers nothing. Where a phase falls is always asked of the program's own helpers (`getCurrentPhase`,
 * `isDeloadActive`, `earlyDeloadWeekDays` in `phase-engine.ts`); no phase length is worked out here. The pace is the
 * finished lifting sessions of the last 4 weeks divided by 4, from the shared lifting-sessions read. Where the program is
 * not on automatic phases it says so and says which screen already shows its plan.
 */
export const PREVIEW_WEEKS = 8;
/** The pace is read over this many days, today included. */
export const PACE_DAYS = 28;

type Read = Pick<LiftingSession, 'startedAt' | 'endedAt' | 'date'>;

export type PreviewProgram = {
  id: string;
  name: string;
  isActive?: boolean | undefined;
  phaseMode?: string | undefined;
  phaseSetId?: string | null | undefined;
  startedAt?: string | null | undefined;
  sessionsPerCycle?: number | null | undefined;
  earlyDeloadWeekStart?: string | null | undefined;
};
export type PreviewPhase = {
  id?: string | undefined;
  name: string;
  position: number;
  durationCycles: number;
  phaseType: ProgramPhase['phaseType'];
};
export type PreviewPhaseSet = { id: string; phases: readonly PreviewPhase[] };

/** Finished sessions in the last 28 local days, today included, as a rate per week; null with none. */
export function sessionsPerWeek(reads: readonly Read[], today: string): number | null {
  const from = shiftDateStr(today, -(PACE_DAYS - 1));
  let count = 0;
  for (const read of reads) {
    const date = normalizeDateParamIso(read.date);
    if (!read.endedAt || !date) continue;
    if (date >= from && date <= today) count += 1;
  }
  return count === 0 ? null : count / (PACE_DAYS / 7);
}

/** Finished sessions that started after the program did, as the server counts position: by start time, not by session name. */
export function finishedSince(reads: readonly Read[], startedAt: string): number | null {
  const start = Date.parse(startedAt);
  if (Number.isNaN(start)) return null;
  let count = 0;
  for (const read of reads) {
    const at = Date.parse(read.startedAt);
    if (read.endedAt && !Number.isNaN(at) && at > start) count += 1;
  }
  return count;
}

export type PhaseRow = { name: string; type: string; cycles: number; weeks: number | null; current: boolean; text: string };
export type WeekRow = { week: number; from: string; phase: string; text: string };

export type DeloadPreview =
  | { kind: 'no-program'; line: string; label: string }
  | { kind: 'not-automatic'; program: string; line: string; label: string }
  | { kind: 'cannot-place'; program: string; line: string; label: string }
  | {
      kind: 'ready';
      program: string;
      /** "Now: cycle 3 of 4 of Accumulation." */
      now: string;
      /** When the next deload phase starts, or that it is now, or that none is ahead. */
      deload: string;
      early: string | null;
      pace: string;
      phases: PhaseRow[];
      weeks: WeekRow[];
      note: string | null;
      label: string;
    };

const fmtPace = (value: number) => `${(Math.round(value * 10) / 10).toString()}`;
const day = (value: string) => formatDateDisplay(value, 'short');

/**
 * The preview for one program. `phaseSets` are the phone's phase sets; `reads` the lifting sessions (finished ones count).
 * `today` is the person's local day. A program that cannot be placed (no start date, no sessions per cycle, no phases) says
 * so instead of guessing.
 */
export function deloadPreview(
  program: PreviewProgram | null,
  phaseSets: readonly PreviewPhaseSet[] | null | undefined,
  reads: readonly Read[],
  today: string,
): DeloadPreview {
  if (!program) {
    const line = 'No active program yet. Once one is active, its phases are laid out here when it runs on automatic phases.';
    return { kind: 'no-program', line, label: line };
  }
  if (program.phaseMode !== 'automatic') {
    const where =
      program.phaseMode === 'ai_dynamic'
        ? 'Its timeline is on the Plan progress card in Health.'
        : 'It has no phases to lay out; its sessions are on the Programs screen.';
    const line = `${program.name} is ${program.phaseMode === 'ai_dynamic' ? 'planned by the AI' : 'run by hand'}, not on automatic phases. ${where}`;
    return { kind: 'not-automatic', program: program.name, line, label: line };
  }
  const set = phaseSets?.find((candidate) => candidate.id === program.phaseSetId);
  const phases = (set?.phases ?? []).slice().sort((a, b) => a.position - b.position);
  const perCycle = program.sessionsPerCycle ?? 0;
  const done = program.startedAt ? finishedSince(reads, program.startedAt) : null;
  if (phases.length === 0 || perCycle < 1 || done === null) {
    const why =
      phases.length === 0
        ? 'its phases could not be read'
        : perCycle < 1
          ? 'it has no sessions per cycle set'
          : 'it has no start date';
    const line = `${program.name} is on automatic phases, but it cannot be laid out because ${why}.`;
    return { kind: 'cannot-place', program: program.name, line, label: line };
  }
  const list: ProgramPhase[] = phases.map((phase, index) => ({
    id: phase.id ?? `p${index}`,
    phaseSetId: set!.id,
    position: phase.position,
    name: phase.name,
    durationCycles: phase.durationCycles,
    phaseType: phase.phaseType,
  }));
  const rate = sessionsPerWeek(reads, today);
  const at = getCurrentPhase(list, perCycle, done);
  const pace = rate === null ? 'No finished sessions in the last 4 weeks, so no pace to lay the weeks out at.' : `Pace: ${fmtPace(rate)} sessions a week (your last 4 weeks).`;

  // One row per phase: its length at this pace is the helper's own answer for a program standing at its first session.
  let before = 0;
  const rows: PhaseRow[] = list.map((phase) => {
    const standing = getCurrentPhase(list, perCycle, before * perCycle);
    const weeks = rate === null ? null : standing.approxWeeksRemaining(rate);
    const current = !at.blockComplete && at.phase.id === phase.id;
    before += phase.durationCycles;
    const cycles = plural(phase.durationCycles, 'cycle', 'cycles');
    return {
      name: phase.name,
      type: phase.phaseType,
      cycles: phase.durationCycles,
      weeks,
      current,
      text: `${phase.name}: ${cycles}${weeks === null ? '' : `, about ${plural(weeks, 'week', 'weeks')}`}${current ? ' (now)' : ''}`,
    };
  });

  // The next 8 weeks: week 0 is this one; later weeks stand where the pace puts the program's session count.
  const weeks: WeekRow[] = [];
  if (rate !== null) {
    for (let week = 0; week < PREVIEW_WEEKS; week += 1) {
      const result = getCurrentPhase(list, perCycle, done + Math.floor(week * rate));
      const from = shiftDateStr(today, week * 7);
      weeks.push({ week: week + 1, from, phase: result.phase.name, text: `Week ${week + 1}, from ${day(from)}: ${result.phase.name}${result.blockComplete ? ' (last phase finished)' : ''}` });
    }
  }

  const cycleNow = Math.min(at.cycleInPhase, at.totalPhaseCycles);
  const now = at.blockComplete
    ? `Now: the last phase, ${at.phase.name}, has run its ${plural(at.totalPhaseCycles, 'cycle', 'cycles')}.`
    : `Now: cycle ${cycleNow} of ${at.totalPhaseCycles} of ${at.phase.name}.`;

  let deload: string;
  if (isDeloadActive(at.phase, { earlyDeloadWeekStart: program.earlyDeloadWeekStart ?? undefined }, today) && !at.blockComplete) {
    deload = at.phase.phaseType === 'deload' ? `A deload phase is running now (${at.phase.name}).` : 'An early deload week is running now.';
  } else if (at.blockComplete && at.phase.phaseType !== 'deload') {
    deload = 'The program’s phases have all run; none is ahead.';
  } else if (at.blockComplete) {
    deload = 'No later deload phase: the program is at its last phase.';
  } else if (rate === null) {
    const later = list.slice(list.findIndex((phase) => phase.id === at.phase.id) + 1).some((phase) => phase.phaseType === 'deload');
    deload = later
      ? 'A deload phase is later in this program; with no finished sessions in the last 4 weeks there is no date for it.'
      : 'No deload phase is ahead in this program.';
  } else {
    // Walk forward one session at a time through the helper until it lands in a deload phase.
    const limit = Math.ceil(PREVIEW_WEEKS * rate);
    let sessions: number | null = null;
    for (let n = 1; n <= limit; n += 1) {
      const ahead = getCurrentPhase(list, perCycle, done + n);
      if (!ahead.blockComplete && ahead.phase.phaseType === 'deload') {
        sessions = n;
        break;
      }
    }
    deload =
      sessions === null
        ? 'No deload phase starts in the next 8 weeks at this pace.'
        : `The deload phase starts in about ${plural(Math.ceil(sessions / rate), 'week', 'weeks')}, after about ${plural(sessions, 'more session', 'more sessions')} at ${fmtPace(rate)} a week.`;
  }

  const earlyDays = earlyDeloadWeekDays({ earlyDeloadWeekStart: program.earlyDeloadWeekStart ?? undefined });
  const early = earlyDays.length > 0 ? `Early deload week set: ${day(earlyDays[0])} to ${day(earlyDays[earlyDays.length - 1])}.` : null;
  const note = program.startedAt && Date.parse(program.startedAt) < Date.parse(`${shiftDateStr(today, -180)}T00:00:00Z`)
    ? 'This program started more than 180 days ago, and only the last 180 days of sessions are read, so its position may be later than shown.'
    : null;
  return {
    kind: 'ready',
    program: program.name,
    now,
    deload,
    early,
    pace,
    phases: rows,
    weeks,
    note,
    label: [program.name, now, deload, early, pace, ...rows.map((row) => row.text), ...weeks.map((row) => row.text), note].filter(Boolean).join(' '),
  };
}

export const DELOAD_PREVIEW_NOTE =
  'This is your own program read forward at the pace you have trained. It is not a suggestion, and it sets and starts nothing. Position counts your finished sessions since the program started.';
