import { BETWEEN_BLOCKS_LABEL, storedPhaseName } from '@trainingai/shared/ai-periodization/status-labels';
import { normalizeMuscle } from '@trainingai/shared/muscles';
import { daysBetweenDateStrs, isCalendarDate, toAestDay } from '@trainingai/shared/date-utils';
import type { DeloadReasonInput, DeloadStrength } from '@trainingai/shared/ai-periodization/deload-reasons';
import { REST_SIGNAL_KINDS } from '@trainingai/shared/ai-periodization/daily-rest-decision';

export type MuscleAssignment = { muscle: string; role: 'main' | 'secondary' };
export type MuscleRecovery = { muscle: string; pct: number };
export type SetPreview = {
  number: number;
  reps: number;
  percent: number;
  restSeconds: number;
  useFor1rm?: boolean;
};
export type ExercisePreview = {
  id: string;
  name: string;
  muscles: string[];
  sets: SetPreview[];
  setCount: number;
  style: string | null;
  // The session exercise's progression style id, sent with each log as the current app sends it (#3663).
  styleId?: string | null;
  instructions: string | null;
  exerciseType: 'weighted' | 'bodyweight';
  exerciseRole?: 'primary' | 'secondary' | 'accessory' | null;
  deloaded: boolean;
  lastWeights: number[];
  equipment: string[];
  estimated1rm: number | null;
  /**
   * #3671. The all-time personal record, the bar a "New Personal Record" must beat
   * (`beatsPersonalRecord`), and whether `estimated1rm` came from a baseline test, after which the
   * summary shows no change against it, as the current app does.
   */
  allTimePr1rm?: number | null;
  prevFromBaseline?: boolean;
  target80: number | null;
  latestWeight: number | null;
  lastSetMode: 'amrap' | 'plus1' | null;
  mainMuscles?: string[];
  secondaryMuscles?: string[];
  lastReps?: number[];
  lastDate?: string | null;
  prevRepMaxReps?: number | null;
  supersetGroup?: number | null;
  preDeload?: { pct: number; reps: number; sets: number } | null;
  loggedDate?: string | null;
  preDeloadStyle?: SetPreview[] | null;
  preDeloadSets?: number | null;
  /**
   * #3896 step 5: the time of the lift's one-shot ("lighter / heavier next time", ±1 set) this plan
   * carried (`liftPreference.oneShotSetAt` on the served exercise). Echoed in the log, so the server
   * consumes exactly that one-shot; without it a one-shot set for this lift only ends by expiry.
   */
  liftOneShotSetAt?: string | null;
};
export type SessionPreview = {
  id: string;
  name: string;
  position: number;
  durationMinutes: number | null;
  exercises: ExercisePreview[];
  phase: string | null;
  prescriptionPending: boolean;
  /**
   * #4097: `prescription_generated_at` of the AI plan that drives this session's numbers, as the server served
   * it. Copied into the workout at Start and sent with the finish, so the server knows which plan was trained.
   * Null when no AI plan drives it (and from a server that does not send it).
   */
  planGeneratedAt?: string | null;
  /** #4097: the phase that plan was made for (the session's phase when the server served it), sent with the finish. */
  planPhase?: PlanPhase | null;
  isBaseline: boolean;
  icon?: string | null;
  phaseDetail?: string | null;
  lastTrained?: string | null;
  trainedDate?: string | null;
  muscleActivations?: MuscleAssignment[];
  budgetMinutes?: number | null;
};
export type WorkoutProgram = {
  id: string;
  name: string;
  phaseMode: string;
  sessions: SessionPreview[];
};
export type WorkoutCatalog = {
  version: 2;
  origin: string;
  userId: string;
  savedAt: number;
  /**
   * Built from an answer the server marked as missing a read (#4547), typed starting weights among
   * them. Never trusted as fresh, and never held over a good copy.
   */
  partial?: true;
  program: WorkoutProgram | null;
  /** With no program: the server takes an empty workout (#5102). Saved, so it holds offline. */
  emptyWorkouts?: true;
  recommendation: {
    sessionId: string | null;
    isRestDay: boolean;
    reason: string;
    deloadOrRestRecommended?: boolean;
    temperatureAlert?: boolean;
    consecutiveTrainingDays?: number;
    consecutiveRestDays?: number;
    streakWarning?: boolean;
    streakBroken?: boolean;
    /** The daily check's grade of a suggested rest (#3644). */
    deloadStrength?: DeloadStrength;
    /** The inputs the reasons for a suggested rest are worded from (`deloadReasons`). */
    signals?: RecommendationSignals;
    /** #3718: the AI rule's rest signals the daily check saw today, each with its own reason line. */
    restSignals?: RestSignalKind[];
  };
  recovery?: MuscleRecovery[] | null;
};
export type RecommendationSignals = NonNullable<DeloadReasonInput['signals']>;
export type RestSignalKind = NonNullable<DeloadReasonInput['restSignals']>[number];

/** The known rest signals in a response, in order. An unknown one (a newer server) is dropped. */
export function recommendationRestSignals(value: unknown): RestSignalKind[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const known = value.filter((v): v is RestSignalKind => REST_SIGNAL_KINDS.includes(v as RestSignalKind));
  return known.length > 0 ? known : undefined;
}
const DELOAD_STRENGTHS: readonly DeloadStrength[] = ['soft', 'recommended', 'strong'];

/** The few `signals` fields the reasons read. A field that is missing or the wrong shape is left
 *  out, never guessed, so an older or newer server still yields a card. */
export function recommendationSignals(value: unknown): RecommendationSignals | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const out: RecommendationSignals = {};
  const finite = (key: string) =>
    typeof raw[key] === 'number' && Number.isFinite(raw[key]) ? (raw[key] as number) : undefined;
  for (const key of [
    'ouraReadiness',
    'temperatureDeviation',
    'temperatureBaselineDays',
  ] as const) {
    if (raw[key] === null) out[key] = null;
    else if (finite(key) !== undefined) out[key] = finite(key);
  }
  if (finite('temperatureAlertThresholdC') !== undefined) {
    out.temperatureAlertThresholdC = finite('temperatureAlertThresholdC');
  }
  for (const key of ['ouraReadinessModelVersion', 'energyLevel'] as const) {
    if (raw[key] === null || typeof raw[key] === 'string') out[key] = raw[key] as string | null;
  }
  return out;
}
export type CatalogIdentity = { origin: string; userId: string };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid workout response.');
  }
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Missing workout identity or name.');
  }
  return value;
}
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Invalid workout number.');
  }
  return value;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error('Invalid workout list.');
  }
  return value;
}
function optionalText(value: unknown) {
  if (value == null || value === '') {
    return null;
  }
  return text(value);
}
export const PLAN_PHASES = ['baseline', 'accumulation', 'intensification', 'realisation', 'deload'] as const;
export type PlanPhase = (typeof PLAN_PHASES)[number];
/** The phase a served plan was made for, or null. Never throws: an unknown value only means none is sent. */
export function planPhaseOf(value: unknown): PlanPhase | null {
  return PLAN_PHASES.find((phase) => phase === value) ?? null;
}
/** An ISO time the server stamped, or null. Never throws: an unknown value only means no echo. */
export function oneShotTime(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null;
}
function optionalDate(value: unknown) {
  const date = optionalText(value);
  if (date && !isCalendarDate(date)) {
    throw new Error('Invalid workout date.');
  }
  return date?.replace(/\//g, '-') ?? null;
}
export function sessionTrainingStatus(
  session: SessionPreview,
  completedDates: string[],
  timezone: string,
  at = new Date(),
) {
  const today = toAestDay(at, timezone);
  const dates = completedDates.map((date) => date.replace(/\//g, '-'));
  const completed = session.trainedDate?.replace(/\//g, '-') === today || dates.includes(today);
  const previous = [session.lastTrained?.replace(/\//g, '-'), ...dates]
    .filter((date): date is string => !!date && date < today)
    .sort()
    .at(-1);
  const days = previous ? daysBetweenDateStrs(previous, today) : null;
  return {
    completed,
    lastTrained:
      days === null
        ? 'Never trained'
        : days === 0
          ? 'Last done today'
          : days === 1
            ? 'Last done yesterday'
            : `Last done ${days} days ago`,
  };
}
function count(value: unknown): number {
  const result = number(value);
  if (!Number.isSafeInteger(result)) {
    throw new Error('Invalid workout count.');
  }
  return result;
}
// A record the server could not read is no record: never a reason to refuse the catalog.
function optionalRecord(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}
function duration(value: unknown) {
  return value == null ? null : number(value);
}
function load(value: unknown) {
  if (value == null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < -100 || value > 500) {
    throw new Error('Invalid exercise load.');
  }
  return value;
}
function unique(ids: string[]) {
  if (new Set(ids).size !== ids.length) {
    throw new Error('Duplicate workout identity.');
  }
}
function exercise(value: unknown, dataDate: string | null = null): ExercisePreview {
  const row = object(value);
  const sets =
    row.progressionStyle == null
      ? []
      : array(row.progressionStyle).map((value, index) => {
          const set = object(value);
          return {
            number: index + 1,
            reps: count(set.reps),
            percent: number(set.pct),
            restSeconds: number(set.restSec),
            ...(typeof set.useFor1rm === 'boolean' ? { useFor1rm: set.useFor1rm } : {}),
          };
        });
  return {
    id: text(row.sessionExerciseId),
    name: text(row.name),
    muscles: row.muscleGroups == null ? [] : [...new Set(array(row.muscleGroups).map(text))],
    sets,
    setCount: row.progressionStyle == null ? count(row.defaultSets) : sets.length,
    style: optionalText(row.styleName),
    styleId: optionalText(row.styleId),
    instructions:
      typeof row.instructions === 'string' && row.instructions.trim() ? row.instructions : null,
    exerciseType: row.exerciseType === 'bodyweight' ? 'bodyweight' : 'weighted',
    exerciseRole: ['primary', 'secondary', 'accessory'].includes(String(row.exerciseRole))
      ? (row.exerciseRole as 'primary' | 'secondary' | 'accessory')
      : null,
    deloaded: row.deloaded === true,
    equipment: row.equipment == null ? [] : array(row.equipment).map(text),
    estimated1rm: duration(row.estimated1rm),
    allTimePr1rm: optionalRecord(row.allTimePr1rm),
    prevFromBaseline: row.prevFromBaseline === true,
    target80: load(row.target80),
    latestWeight: load(row.latestWeight),
    lastSetMode:
      row.lastSetMode === 'amrap' || row.lastSetMode === 'plus1' ? row.lastSetMode : null,
    lastWeights:
      row.lastSetWeights == null
        ? []
        : array(row.lastSetWeights).map((value) => {
            if (
              typeof value !== 'number' ||
              !Number.isFinite(value) ||
              value < -100 ||
              value > 500
            ) {
              throw new Error('Invalid previous weight.');
            }
            return value;
          }),
    mainMuscles: row.mainMuscles == null ? [] : array(row.mainMuscles).map(text),
    secondaryMuscles: row.secondaryMuscles == null ? [] : array(row.secondaryMuscles).map(text),
    lastReps: row.lastReps == null ? [] : array(row.lastReps).map(count),
    lastDate: optionalDate(row.lastDate),
    // An average of the last session's reps (`avg_reps`, one decimal), so 8, 8, 9 arrives as 8.3.
    prevRepMaxReps: row.prevRepMaxReps == null ? null : number(row.prevRepMaxReps),
    supersetGroup: row.supersetGroup == null ? null : count(row.supersetGroup),
    preDeload:
      row.preDeload == null
        ? null
        : {
            pct: number(object(row.preDeload).pct),
            reps: count(object(row.preDeload).reps),
            sets: count(object(row.preDeload).sets),
          },
    loggedDate: row.loggedTodayInSession === true ? dataDate : null,
    preDeloadSets: row.preDeloadSets == null ? null : count(row.preDeloadSets),
    liftOneShotSetAt:
      row.liftPreference != null && typeof row.liftPreference === 'object'
        ? oneShotTime((row.liftPreference as Record<string, unknown>).oneShotSetAt)
        : null,
    preDeloadStyle:
      row.preDeloadStyle == null
        ? null
        : array(row.preDeloadStyle).map((value, index) => {
            const set = object(value);
            return {
              number: index + 1,
              reps: count(set.reps),
              percent: number(set.pct),
              restSeconds: number(set.restSec),
              useFor1rm: typeof set.useFor1rm === 'boolean' ? set.useFor1rm : undefined,
            };
          }),
  };
}

export function buildCatalog(
  metaValue: unknown,
  nextValue: unknown,
  allValue: unknown,
  identity: CatalogIdentity,
  now = Date.now(),
): WorkoutCatalog {
  const meta = object(metaValue);
  const next = object(nextValue);
  if (typeof next.isRestDay !== 'boolean') {
    throw new Error('Invalid session recommendation.');
  }
  const recommendation = {
    sessionId: next.session == null ? null : text(object(next.session).id),
    isRestDay: next.isRestDay,
    reason: text(next.reason),
    ...(typeof next.deloadOrRestRecommended === 'boolean'
      ? { deloadOrRestRecommended: next.deloadOrRestRecommended }
      : {}),
    ...(typeof next.temperatureAlert === 'boolean'
      ? { temperatureAlert: next.temperatureAlert }
      : {}),
    ...(typeof next.consecutiveTrainingDays === 'number'
      ? { consecutiveTrainingDays: count(next.consecutiveTrainingDays) }
      : {}),
    ...(typeof next.consecutiveRestDays === 'number'
      ? { consecutiveRestDays: count(next.consecutiveRestDays) }
      : {}),
    ...(typeof next.streakWarning === 'boolean' ? { streakWarning: next.streakWarning } : {}),
    ...(typeof next.streakBroken === 'boolean' ? { streakBroken: next.streakBroken } : {}),
    ...(DELOAD_STRENGTHS.includes(next.deloadStrength as DeloadStrength)
      ? { deloadStrength: next.deloadStrength as DeloadStrength }
      : {}),
    ...(recommendationSignals(next.signals) ? { signals: recommendationSignals(next.signals) } : {}),
    ...(recommendationRestSignals(next.restSignals)
      ? { restSignals: recommendationRestSignals(next.restSignals) }
      : {}),
  };
  const base = {
    version: 2 as const,
    origin: identity.origin,
    userId: identity.userId,
    savedAt: now,
    recommendation,
    recovery: null,
  };
  if (!meta.program) {
    if (
      array(meta.exercises).length ||
      array(meta.sessions).length ||
      recommendation.sessionId
    ) {
      throw new Error('Inconsistent program response.');
    }
    // #5102: only a server that says so keeps an empty workout apart from a program's.
    return { ...base, program: null, ...(meta.emptyWorkouts === true ? { emptyWorkouts: true as const } : {}) };
  }
  const program = object(meta.program);
  // Not `isActive`: with the active program deleted the server answers with the oldest remaining (#5194).
  if (program.userId !== identity.userId) {
    throw new Error('The program belongs to a different account.');
  }
  const programId = text(program.id);
  const perSession = object(object(allValue).perSession);
  const estimates =
    meta.estimatedMinBySession == null ? {} : object(meta.estimatedMinBySession);
  const sessions = array(program.sessions)
    .map((value): SessionPreview => {
      const session = object(value);
      const id = text(session.id);
      const data = object(perSession[id]);
      const dataProgram = object(data.program);
      if (
        session.programId !== programId ||
        object(data.session).id !== id ||
        dataProgram.id !== programId ||
        dataProgram.userId !== identity.userId
      ) {
        throw new Error('The program changed while loading.');
      }
      const exercises = array(data.exercises).map((value) =>
        exercise(value, optionalDate(data.dataDate)),
      );
      const allowed = new Set(array(session.exercises).map((value) => text(object(value).id)));
      if (exercises.some((value) => !allowed.has(value.id))) {
        throw new Error('An exercise belongs to a different session.');
      }
      unique(exercises.map((value) => value.id));
      const betweenBlocks = data.phaseStatus != null && object(data.phaseStatus).blockComplete === true;
      const phase =
        data.phaseStatus == null
          ? null
          : betweenBlocks
            ? BETWEEN_BLOCKS_LABEL
            : storedPhaseName(text(object(object(data.phaseStatus).phase).name));
      const phaseStatus = data.phaseStatus == null ? null : object(data.phaseStatus);
      const phaseDetail = !phaseStatus
        ? null
        : phaseStatus.isDeloadActive
          ? object(phaseStatus.phase).phaseType === 'deload'
            ? 'Deload week'
            : 'Recovery week'
          : betweenBlocks
            ? phase
            : phaseStatus.openEnded &&
              typeof phaseStatus.weekNumber === 'number' &&
              typeof phaseStatus.windowWeeks === 'number'
            ? `${phase} · week ${phaseStatus.weekNumber} of ${phaseStatus.windowWeeks}`
            : phaseStatus.openEnded && typeof phaseStatus.phaseSessionNumber === 'number'
              ? `${phase} · Session ${phaseStatus.phaseSessionNumber}`
              : typeof phaseStatus.cycleInPhase === 'number' &&
                typeof phaseStatus.totalPhaseCycles === 'number'
              ? `${phase} · Cycle ${phaseStatus.cycleInPhase}/${phaseStatus.totalPhaseCycles}`
              : phase;
      const dates = array(data.exercises)
        .map((value) => optionalDate(object(value).lastDate))
        .filter((value): value is string => !!value)
        .sort();
      const muscleActivations = [
        ...new Set(exercises.flatMap((value) => value.muscles).map(normalizeMuscle)),
      ].map((muscle) => ({ muscle, role: 'main' as const }));
      if (typeof data.aiPrescriptionPending !== 'boolean') {
        throw new Error('Invalid prescription status.');
      }
      return {
        id,
        name: text(session.name),
        position: count(session.position),
        durationMinutes: duration(estimates[id]),
        exercises,
        phase,
        prescriptionPending: data.aiPrescriptionPending,
        planGeneratedAt: oneShotTime(data.prescriptionGeneratedAt),
        planPhase: planPhaseOf(data.prescriptionPhase),
        isBaseline: data.phaseStatus != null && object(data.phaseStatus).isBaseline === true,
        icon: optionalText(session.icon),
        phaseDetail,
        // #4597: the server's date for this session itself. An exercise's `lastDate` is that lift's last
        // log in any session, so a lift Legs shares with Lower gave Legs Lower's date. A server that
        // does not send the field yet (an older release) still gets the lift-based answer.
        lastTrained: 'lastTrainedDate' in data ? optionalDate(data.lastTrainedDate) : (dates.at(-1) ?? null),
        trainedDate: array(data.exercises).some(
          (value) => object(value).loggedTodayInSession === true,
        )
          ? optionalDate(data.dataDate)
          : null,
        muscleActivations,
        budgetMinutes: duration(session.timeBudgetMinutes),
      };
    })
    .sort((a, b) => a.position - b.position);
  unique(sessions.map((value) => value.id));
  if (
    recommendation.sessionId &&
    !sessions.some((value) => value.id === recommendation.sessionId)
  ) {
    throw new Error('The recommended session is no longer in this program.');
  }
  if (recommendation.sessionId && next.estimatedDurationMin != null) {
    sessions.find((value) => value.id === recommendation.sessionId)!.durationMinutes = duration(
      next.estimatedDurationMin,
    );
  }
  return {
    ...base,
    program: {
      id: programId,
      name: text(program.name),
      phaseMode: text(program.phaseMode),
      sessions,
    },
  };
}

export function readSavedCatalog(
  raw: string | null,
  identity: CatalogIdentity,
): WorkoutCatalog | null {
  if (!raw) {
    return null;
  }
  try {
    const saved = object(JSON.parse(raw));
    if (
      saved.version !== 2 ||
      saved.origin !== identity.origin ||
      saved.userId !== identity.userId
    ) {
      return null;
    }
    number(saved.savedAt);
    const recommendation = object(saved.recommendation);
    text(recommendation.reason);
    if (typeof recommendation.isRestDay !== 'boolean') {
      return null;
    }
    const sessionId = recommendation.sessionId === null ? null : text(recommendation.sessionId);
    for (const key of [
      'deloadOrRestRecommended',
      'temperatureAlert',
      'streakWarning',
      'streakBroken',
    ]) {
      if (recommendation[key] !== undefined && typeof recommendation[key] !== 'boolean') {
        return null;
      }
    }
    if (recommendation.consecutiveTrainingDays !== undefined) {
      count(recommendation.consecutiveTrainingDays);
    }
    if (recommendation.consecutiveRestDays !== undefined) {
      count(recommendation.consecutiveRestDays);
    }
    if (
      recommendation.deloadStrength !== undefined &&
      !DELOAD_STRENGTHS.includes(recommendation.deloadStrength as DeloadStrength)
    ) {
      return null;
    }
    if (recommendation.signals !== undefined) {
      recommendation.signals = recommendationSignals(recommendation.signals);
    }
    if (recommendation.restSignals !== undefined) {
      recommendation.restSignals = recommendationRestSignals(recommendation.restSignals);
    }
    if (saved.emptyWorkouts !== true) {
      delete saved.emptyWorkouts;
    }
    if (saved.program !== null) {
      const program = object(saved.program);
      text(program.id);
      text(program.name);
      text(program.phaseMode);
      const sessions = array(program.sessions);
      const ids = sessions.map((value) => {
        const session = object(value);
        session.icon = optionalText(session.icon);
        session.phaseDetail = optionalText(session.phaseDetail);
        session.lastTrained = optionalDate(session.lastTrained);
        session.trainedDate = optionalDate(session.trainedDate);
        session.budgetMinutes = duration(session.budgetMinutes);
        if (session.muscleActivations != null) {
          session.muscleActivations = readAssignments(session.muscleActivations);
        }
        text(session.name);
        count(session.position);
        if (session.durationMinutes !== null) {
          number(session.durationMinutes);
        }
        if (session.phase !== null) {
          text(session.phase);
        }
        if (
          typeof session.prescriptionPending !== 'boolean' ||
          typeof session.isBaseline !== 'boolean'
        ) {
          throw new Error('Invalid saved prescription status.');
        }
        // #4097: a catalogue saved before this build has no such key: "unknown", not "no plan". Only a build
        // that knew to ask says there was none (null), and only that is sent to the server as such.
        if ('planGeneratedAt' in session) session.planGeneratedAt = oneShotTime(session.planGeneratedAt);
        if ('planPhase' in session) session.planPhase = planPhaseOf(session.planPhase);
        const exercises = array(session.exercises);
        unique(
          exercises.map((value) => {
            const row = object(value);
            text(row.name);
            array(row.muscles).forEach(text);
            count(row.setCount);
            row.equipment = row.equipment == null ? [] : array(row.equipment).map(text);
            row.estimated1rm = duration(row.estimated1rm);
            row.allTimePr1rm = optionalRecord(row.allTimePr1rm);
            row.prevFromBaseline = row.prevFromBaseline === true;
            row.target80 = load(row.target80);
            row.latestWeight = load(row.latestWeight);
            if (
              row.lastSetMode != null &&
              !['amrap', 'plus1'].includes(String(row.lastSetMode))
            ) {
              throw new Error('Invalid saved set mode.');
            }
            row.lastSetMode ??= null;
            row.mainMuscles = row.mainMuscles == null ? [] : array(row.mainMuscles).map(text);
            row.secondaryMuscles =
              row.secondaryMuscles == null ? [] : array(row.secondaryMuscles).map(text);
            row.lastReps = row.lastReps == null ? [] : array(row.lastReps).map(count);
            row.lastDate = optionalDate(row.lastDate);
            row.prevRepMaxReps = row.prevRepMaxReps == null ? null : number(row.prevRepMaxReps);
            row.supersetGroup = row.supersetGroup == null ? null : count(row.supersetGroup);
            row.loggedDate = optionalDate(row.loggedDate);
            row.preDeloadSets = row.preDeloadSets == null ? null : count(row.preDeloadSets);
            row.liftOneShotSetAt = oneShotTime(row.liftOneShotSetAt);
            if (row.preDeloadStyle != null) {
              array(row.preDeloadStyle).forEach((value) => {
                const set = object(value);
                count(set.number);
                count(set.reps);
                number(set.percent);
                number(set.restSeconds);
              });
            }
            if (row.preDeload != null) {
              const before = object(row.preDeload);
              number(before.pct);
              count(before.reps);
              count(before.sets);
            }
            if (
              !['weighted', 'bodyweight'].includes(String(row.exerciseType)) ||
              typeof row.deloaded !== 'boolean'
            ) {
              throw new Error('Invalid saved exercise.');
            }
            array(row.lastWeights).forEach((value) => {
              if (
                typeof value !== 'number' ||
                !Number.isFinite(value) ||
                value < -100 ||
                value > 500
              ) {
                throw new Error('Invalid saved weight.');
              }
            });
            if (row.style !== null) {
              text(row.style);
            }
            if (row.styleId != null) {
              text(row.styleId);
            }
            if (row.instructions !== null) {
              text(row.instructions);
            }
            unique(
              array(row.sets).map((value) => {
                const set = object(value);
                count(set.number);
                count(set.reps);
                number(set.percent);
                number(set.restSeconds);
                if (set.useFor1rm !== undefined && typeof set.useFor1rm !== 'boolean') {
                  throw new Error('Invalid saved set.');
                }
                return String(set.number);
              }),
            );
            return text(row.id);
          }),
        );
        return text(session.id);
      });
      unique(ids);
      if (sessionId && !ids.includes(sessionId)) {
        return null;
      }
    } else if (sessionId) {
      return null;
    }
    saved.recovery = saved.recovery == null ? null : readRecovery({ muscles: saved.recovery });
    return saved as WorkoutCatalog;
  } catch {
    return null;
  }
}

function readAssignments(value: unknown): MuscleAssignment[] {
  return array(value).map((value) => {
    const row = object(value);
    if (row.role !== 'main' && row.role !== 'secondary') {
      throw new Error('Invalid muscle assignment.');
    }
    return { muscle: normalizeMuscle(text(row.muscle)), role: row.role };
  });
}

export function readExerciseMuscles(value: unknown): Map<string, MuscleAssignment[]> {
  return new Map(
    array(object(value).exercises).map((value) => {
      const row = object(value);
      return [text(row.name).toLowerCase(), readAssignments(row.muscles)];
    }),
  );
}

export function readRecovery(value: unknown): MuscleRecovery[] {
  return array(object(value).muscles)
    .map((value) => {
      const row = object(value);
      const pct = number(row.pct);
      if (pct > 100) {
        throw new Error('Invalid muscle recovery.');
      }
      return { muscle: normalizeMuscle(text(row.muscle)), pct };
    })
    .sort((a, b) => a.pct - b.pct || a.muscle.localeCompare(b.muscle));
}

export function applyMuscleLibrary(
  catalog: WorkoutCatalog,
  library: Map<string, MuscleAssignment[]>,
) {
  for (const session of catalog.program?.sessions ?? []) {
    const seen = new Map<string, 'main' | 'secondary'>();
    for (const exercise of session.exercises) {
      const assignments =
        library.get(exercise.name.toLowerCase()) ??
        exercise.muscles.map((muscle) => ({
          muscle: normalizeMuscle(muscle),
          role: 'main' as const,
        }));
      for (const assignment of assignments) {
        if (!seen.has(assignment.muscle) || assignment.role === 'main') {
          seen.set(assignment.muscle, assignment.role);
        }
      }
    }
    session.muscleActivations = [...seen].map(([muscle, role]) => ({ muscle, role }));
  }
}

export function readSessionResponse(
  value: unknown,
  identity: CatalogIdentity,
  programId: string,
  sessionId: string,
): SessionPreview {
  const data = object(value);
  const program = object(data.program);
  const session = object(data.session);
  if (program.id !== programId || session.id !== sessionId) {
    throw new Error('The program changed. Refresh it before starting.');
  }
  const catalog = buildCatalog(
    { program: { ...program, sessions: [session] } },
    { isRestDay: false, reason: 'Selected session', session },
    { perSession: { [sessionId]: data } },
    identity,
  );
  return catalog.program!.sessions[0];
}
