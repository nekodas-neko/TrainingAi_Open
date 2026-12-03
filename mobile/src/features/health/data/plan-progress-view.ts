import { z } from 'zod';
import { formatDateDisplay, toAestDay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { phaseLabel } from '@trainingai/shared/ai-periodization/status-labels';
import { plannedLoad } from '@trainingai/shared/workout/load-rounding';
import { loadLabel } from '../../workouts/logging/preferences.ts';

// #3901: the AI plan's progress, read from `GET /api/ai-periodization/plan-progress`. Everything
// printed here comes from that route; the only arithmetic is layout fractions.

const PHASES = ['accumulation', 'intensification', 'realisation', 'deload'] as const;
const phase = z.enum(PHASES);
const share = z.number().finite().nullable();

const timelineSchema = z.object({
  phases: z.array(
    z.object({
      phase,
      windowWeeks: z.number().finite().nonnegative(),
      state: z.enum(['past', 'current', 'upcoming']),
    }),
  ),
  currentPhase: phase,
  phaseStartedAt: z.string(),
  weekNumber: z.number().int(),
  trainingWeeksDone: z.number().int(),
  windowWeeks: z.number().finite().positive(),
  overrunWeeks: z.number().int().nonnegative(),
  nextPhase: phase,
  nextPhaseDue: z.string(),
});

const sessionRowSchema = z.object({
  workoutSessionId: z.string(),
  day: z.string(),
  repShare: share,
  against: z.enum(['beat', 'met', 'short', 'heavier', 'not_compared']),
});

const liftSchema = z.object({
  exerciseName: z.string(),
  role: z.string(),
  sessions: z.array(sessionRowSchema),
  status: z.enum(['on-plan', 'holding', 'behind']).nullable(),
});

const nextTimeSchema = z.object({
  exerciseName: z.string(),
  direction: z.enum(['up', 'hold', 'down']),
  fromKg: z.number().finite(),
  toKg: z.number().finite(),
  sets: z.number().finite().nullable(),
  reps: z.number().finite().nullable(),
  why: z.string().nullable(),
  reason: z.string(),
});

const progressSchema = z.object({
  timeline: timelineSchema.nullable(),
  adherence: z.object({
    sessions: z.object({ done: z.number(), planned: z.number() }),
    repsHitShare: share,
    restKeptShare: share,
    effortByWeek: z.array(
      z.object({ weekStart: z.string(), easier: z.number(), asExpected: z.number(), harder: z.number() }),
    ),
  }),
  lifts: z.array(liftSchema),
  nextTime: z.array(nextTimeSchema),
});

/** The route answers `{ progress: null }` for a person with no AI program. */
export const planProgressResponse = z.object({ progress: progressSchema.nullable() });
export type PlanProgressData = z.infer<typeof progressSchema>;
export type PlanTimelineData = z.infer<typeof timelineSchema>;
export type PlanLiftData = z.infer<typeof liftSchema>;
export type PlanNextTime = z.infer<typeof nextTimeSchema>;

/**
 * The route is strict: it takes `all` and `next` and nothing else, and answers 400 to any other
 * parameter, a cache-buster included. A flag that is off is left out.
 */
export function planProgressQuery(opts: { all?: boolean; next?: boolean }): Record<string, string> {
  return { ...(opts.all ? { all: '1' } : {}), ...(opts.next ? { next: '1' } : {}) };
}

export const planProgressSpec = (opts: { all?: boolean; next?: boolean } = {}) => ({
  path: '/api/ai-periodization/plan-progress',
  query: planProgressQuery(opts),
  ttl: 300_000,
  schema: planProgressResponse,
});

/**
 * A key change (the "All lifts" toggle) starts with no data for the new key. The screen keeps the last
 * good answer on show meanwhile, so the body and the toggle never vanish, and it reads busy.
 */
export function holdLastGood<T>(current: T | null | undefined, last: T | null): { shown: T | null; stale: boolean } {
  if (current != null) return { shown: current, stale: false };
  return { shown: last, stale: last != null };
}

export type ScreenBody = 'plan' | 'error' | 'no-plan' | 'baseline' | 'waiting';

/** Which body the screen draws: a first-load failure with nothing saved is an error, not a blank. */
export function screenBody(data: z.infer<typeof planProgressResponse> | null | undefined, error: string | null): ScreenBody {
  if (!data) return error ? 'error' : 'waiting';
  if (data.progress === null) return 'no-plan';
  return data.progress.timeline ? 'plan' : 'baseline';
}

/** What a surface shows: null when there is no AI program (or no timeline to place it on). */
export function planProgressOf(data: z.infer<typeof planProgressResponse> | null | undefined) {
  const progress = data?.progress ?? null;
  return progress?.timeline ? { ...progress, timeline: progress.timeline } : null;
}

// ── The timeline ──────────────────────────────────────────────────────────────────────────

export type StripSegment = {
  phase: (typeof PHASES)[number];
  label: string;
  /** Share of the strip's width: this phase's window over every window. */
  fraction: number;
  state: 'past' | 'current' | 'upcoming';
  /** How full a segment is drawn: a past one whole, the current one by its week, an upcoming one empty. */
  fill: number;
};

const weeksTotal = (t: PlanTimelineData) => t.phases.reduce((sum, p) => sum + p.windowWeeks, 0);

/** Segment widths are the phase windows in weeks, so the strip is drawn to scale. */
export function phaseStrip(t: PlanTimelineData): StripSegment[] {
  const total = weeksTotal(t);
  return t.phases.map((p, i) => ({
    phase: p.phase,
    label:
      i === 0
        ? `${phaseLabel(p.phase)} · ${p.windowWeeks} wk`
        : p.phase === 'deload' && p.windowWeeks === 1
          ? phaseLabel(p.phase)
          : `${phaseLabel(p.phase)} · ${p.windowWeeks}`,
    fraction: total > 0 ? p.windowWeeks / total : 1 / t.phases.length,
    state: p.state,
    fill:
      p.state === 'past'
        ? 1
        : p.state === 'upcoming'
          ? 0
          : Math.min(1, Math.max(0, t.weekNumber / t.windowWeeks)),
  }));
}

/** Where the "you are here" pin sits along the strip, 0 to 1. */
export function pinPosition(t: PlanTimelineData): number {
  const strip = phaseStrip(t);
  let before = 0;
  for (const s of strip) {
    if (s.state === 'current') return Math.min(1, before + s.fraction * s.fill);
    before += s.fraction;
  }
  return 0;
}

/**
 * The pin's left edge in pixels. Segments share the width left after the gaps between them, so the
 * pin adds one gap for each it has crossed (the current segment's index).
 */
export function pinOffset(width: number, gap: number, segmentCount: number, currentIndex: number, pin: number, pinWidth = 2): number {
  const raw = (width - gap * Math.max(0, segmentCount - 1)) * pin + gap * currentIndex;
  return Math.min(Math.max(0, width - pinWidth), Math.max(0, raw));
}

export type TimelineView = {
  eyebrow: string;
  totalWeeksBadge: string;
  heading: string;
  /** "<Next phase> starts **<date>**. The phase moves on by itself." as plain and bold runs. */
  nextLine: { text: string; bold?: boolean }[];
  overrun: { badge: string; line: string } | null;
};

/** The device's zone, which is where the person trains; the route's day strings are already local days. */
export const deviceTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function timelineView(t: PlanTimelineData, tz: string = deviceTimezone()): TimelineView {
  const current = phaseLabel(t.currentPhase);
  const next = phaseLabel(t.nextPhase);
  const block = PHASES.indexOf(t.currentPhase) + 1;
  const started = formatDateDisplay(toAestDay(new Date(t.phaseStartedAt), tz), 'short');
  return {
    eyebrow: `Block ${block} · started ${started}`,
    totalWeeksBadge: `${weeksTotal(t)} wk`,
    heading: `${current} · week ${t.weekNumber} of ${t.windowWeeks}`,
    nextLine: [
      { text: `${next} starts ` },
      { text: formatDateDisplay(t.nextPhaseDue, 'short'), bold: true },
      { text: '. The phase moves on by itself.' },
    ],
    overrun:
      t.overrunWeeks > 0
        ? {
            badge: `Over by ${plural(t.overrunWeeks, 'week', 'weeks')}`,
            line: `${current} has run ${t.weekNumber} weeks of ${t.windowWeeks}. The next plan moves to ${next}${next.endsWith('.') ? '' : '.'}`,
          }
        : null,
  };
}

// ── The tiles ─────────────────────────────────────────────────────────────────────────────

export type TileView = { value: string; label: string; caption: string };

const percent = (value: number | null) => (value == null ? '–' : `${Math.round(value * 100)}%`);

export function adherenceTiles(a: PlanProgressData['adherence']): TileView[] {
  return [
    { value: `${a.sessions.done} of ${a.sessions.planned}`, label: 'Sessions', caption: 'planned so far' },
    { value: percent(a.repsHitShare), label: 'Reps hit', caption: 'of planned' },
    { value: percent(a.restKeptShare), label: 'Rest kept', caption: 'full rest taken' },
  ];
}

// ── Planned against done ──────────────────────────────────────────────────────────────────

export type ColumnKind = 'done' | 'missed' | 'deload';
export type LiftColumn = { key: string; fill: number; kind: ColumnKind; label: string };
export type StatusView = { word: 'On plan' | 'Holding' | 'Behind'; icon: 'check' | 'minus' | 'down' };
export type LiftRowView = {
  name: string;
  next: string | null;
  columns: LiftColumn[];
  status: StatusView | null;
};

const STATUS: Record<NonNullable<PlanLiftData['status']>, StatusView> = {
  'on-plan': { word: 'On plan', icon: 'check' },
  holding: { word: 'Holding', icon: 'minus' },
  behind: { word: 'Behind', icon: 'down' },
};

/** A column is the share of planned reps done: short of the plan is the warning tone, a deload phase's own. */
export function liftColumn(
  row: PlanLiftData['sessions'][number],
  inDeload: boolean,
): LiftColumn {
  const fill = row.repShare == null ? 0 : Math.min(1, Math.max(0, row.repShare));
  // The route's own read of the session: short of the plan, not a share re-derived here.
  const missed = row.against === 'short';
  return {
    key: row.workoutSessionId,
    fill,
    kind: missed ? 'missed' : inDeload ? 'deload' : 'done',
    label:
      row.repShare == null
        ? `${formatDateDisplay(row.day, 'short')}: no plan to compare`
        : `${formatDateDisplay(row.day, 'short')}: ${Math.round(fill * 100)}% of planned reps${missed ? ', reps missed' : ''}`,
  };
}

/** A lift's logged unit; kilograms until a set card's toggle says otherwise. */
export type UnitOf = (exerciseName: string) => 'kg' | 'lb';

/** "Next: 3 × 8 @ 82.5 kg"; "Next: 82.5 kg" when the stored plan has no sets or reps. A pound lift's
 *  load rounds up to a real 2.5 lb step, as the workout screens do (#4229). */
function nextLine(c: PlanProgressData['nextTime'][number], unit: 'kg' | 'lb') {
  const load = loadLabel(plannedLoad(c.toKg, unit).kg, unit);
  return c.sets != null && c.reps != null ? `Next: ${c.sets} × ${c.reps} @ ${load}` : `Next: ${load}`;
}

export function liftRows(
  data: PlanProgressData,
  unitOf: UnitOf = () => 'kg',
): LiftRowView[] {
  const timeline = data.timeline;
  const inDeload = timeline?.currentPhase === 'deload';
  const next = new Map(data.nextTime.map((c) => [c.exerciseName, c]));
  return data.lifts.map((lift) => {
    const change = next.get(lift.exerciseName);
    return {
      name: lift.exerciseName,
      next: change ? nextLine(change, unitOf(lift.exerciseName)) : null,
      columns: lift.sessions.map((s) => liftColumn(s, inDeload)),
      status: lift.status ? STATUS[lift.status] : null,
    };
  });
}

// ── How the sets felt ─────────────────────────────────────────────────────────────────────

export type EffortView = {
  total: number;
  parts: { key: 'easier' | 'asExpected' | 'harder'; label: string; count: number; fraction: number }[];
};

export function effortView(weeks: PlanProgressData['adherence']['effortByWeek']): EffortView {
  const sum = { easier: 0, asExpected: 0, harder: 0 };
  for (const w of weeks) {
    sum.easier += w.easier;
    sum.asExpected += w.asExpected;
    sum.harder += w.harder;
  }
  const total = sum.easier + sum.asExpected + sum.harder;
  const label = { easier: 'Easier', asExpected: 'As expected', harder: 'Harder' } as const;
  return {
    total,
    parts: (['easier', 'asExpected', 'harder'] as const).map((key) => ({
      key,
      label: label[key],
      count: sum[key],
      fraction: total > 0 ? sum[key] / total : 0,
    })),
  };
}

// ── The recap card ────────────────────────────────────────────────────────────────────────

export type RecapRow = {
  name: string;
  direction: PlanNextTime['direction'];
  change: string;
  reason: string;
};

/**
 * Every lift that changes next time, plus a hold that has a reason (the "Same weight" row). A hold
 * with no reason is the plan's own bar and is left out. A move with no `why` still reads the route's
 * `reason`, which is `reasonLine`'s fallback for it.
 */
export function recapRows(data: PlanProgressData, unitOf: UnitOf = () => 'kg'): RecapRow[] {
  return data.nextTime
    .filter((c) => c.direction !== 'hold' || c.why != null)
    .map((c) => ({
      name: c.exerciseName,
      direction: c.direction,
      change: c.direction === 'hold' ? 'Same weight' : `${loadLabel(c.toKg, unitOf(c.exerciseName))} next time`,
      reason: c.reason,
    }));
}

export type RecapCardView = {
  eyebrow: string;
  heading: string;
  strip: StripSegment[];
  pin: number;
  rows: RecapRow[];
};

/** The 3A card; null when there is no AI program or nothing changes next time. */
export function recapCardView(
  data: z.infer<typeof planProgressResponse> | null | undefined,
  unitOf: UnitOf = () => 'kg',
  tz: string = deviceTimezone(),
): RecapCardView | null {
  const progress = planProgressOf(data);
  if (!progress) return null;
  const rows = recapRows(progress, unitOf);
  if (rows.length === 0) return null;
  return {
    eyebrow: 'Plan progress',
    heading: timelineView(progress.timeline, tz).heading,
    strip: phaseStrip(progress.timeline),
    pin: pinPosition(progress.timeline),
    rows,
  };
}

/** Name → logged unit, from the journal's newest workout that trained the lift. */
export function liftUnitLookup(
  workouts: readonly {
    startedAt: number | string;
    exercises: readonly { id: string; name: string; relogOf?: string | null }[];
  }[],
  units: Record<string, 'kg' | 'lb'>,
): UnitOf {
  const sorted = [...workouts].sort((a, b) => Number(new Date(b.startedAt)) - Number(new Date(a.startedAt)));
  return (name) => {
    for (const w of sorted) {
      for (const e of w.exercises) {
        if (e.name === name) return units[e.relogOf ?? e.id] ?? 'kg';
      }
    }
    return 'kg';
  };
}
