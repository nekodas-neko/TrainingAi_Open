import { z } from 'zod';
import { GeneratedProgramSchema } from '@trainingai/shared/validation/generated-program';
import { mostUsedStyleId } from '@trainingai/shared/workout/default-style';
import {
  BLOCK_WEEKS_MAX,
  BLOCK_WEEKS_MIN,
  blockPhaseWeeks,
  fitPhaseCycles,
} from '@trainingai/shared/ai-periodization/block-length';
import type { ProgramDraft } from './editor-model';
import type { LibraryExercise, SavedStyle } from '../workouts/data/models';

/** What the builder starts on (owner, 1 Jan 2027, #5365). */
export const DEFAULT_BLOCK_WEEKS = 8;
export const BuilderInputSchema = z.object({
  programName: z.string(),
  equipment: z.array(z.string()),
  sessionsPerWeek: z.number().int().min(1).max(7),
  timePerSessionMinutes: z.number().int().min(30).max(180).nullable(),
  musclesToFocus: z.array(z.string()),
  goal: z.enum(['hypertrophy', 'strength+hypertrophy', 'powerbuilding', 'strength']),
  progressionMode: z.enum(['linear', 'phase', 'ai']),
  phaseStructureName: z.string(),
  totalWeeks: z.number().int().min(4).max(52),
  /** AI training only: the block length in training weeks, or null for automatic. A draft saved before it has none. */
  blockWeeks: z
    .number()
    .int()
    .min(BLOCK_WEEKS_MIN)
    .max(BLOCK_WEEKS_MAX)
    .nullable()
    .default(DEFAULT_BLOCK_WEEKS),
  scheduleType: z.enum(['rotation', 'weekly']),
  rotationRestAfterN: z.number().int().min(1).max(7),
  weeklyDays: z.array(z.number().int().min(0).max(6)),
  referenceProgramId: z.string().optional(),
});
export type BuilderInputs = z.infer<typeof BuilderInputSchema>;
export type GeneratedProgram = z.infer<typeof GeneratedProgramSchema>;
/**
 * Training days in week order, once each (#3840). The k-th day runs session k mod n, so the order
 * decides which session lands on which day; the server's neighbour check sorts the same way, and
 * the web builder keeps its list sorted. A draft saved before this kept the order days were tapped.
 */
export function sortedWeekDays(days: readonly number[]): number[] {
  return [...new Set(days)].sort((a, b) => a - b);
}
/**
 * The `/api/generate-program` reply: the program and the plain-sentence notes from the server's
 * check (#3751). A reply without notes, or with a malformed entry, keeps the program.
 */
export const GenerateProgramResponseSchema = z.object({
  program: GeneratedProgramSchema,
  notes: z
    .array(z.unknown())
    .optional()
    .transform((notes) => (notes ?? []).filter((n): n is string => typeof n === 'string')),
});
/** The muscles the Muscle focus step offers. */
export const BUILDER_MUSCLES = [
  'Chest',
  'Lats',
  'Upper Back',
  'Lower Back',
  'Traps',
  'Shoulders',
  'Biceps',
  'Triceps',
  'Forearms',
  'Quads',
  'Hamstrings',
  'Glutes',
  'Calves',
  'Core',
];
export function allMusclesChosen(chosen: readonly string[]): boolean {
  return BUILDER_MUSCLES.every((muscle) => chosen.includes(muscle));
}
/** Select all, or clear them once every one is chosen. */
export function toggleAllMuscles(chosen: readonly string[]): string[] {
  return allMusclesChosen(chosen) ? [] : [...BUILDER_MUSCLES];
}
export function builderSteps(mode: BuilderInputs['progressionMode']) {
  return mode === 'ai'
    ? [1, 2, 3, 4, 5, 6, 7, 11]
    : mode === 'linear'
      ? [1, 2, 3, 4, 5, 6, 7, 9, 10]
      : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
}
/** The lengths offered, plus the one already chosen when it is another. */
export function blockLengthOptions(chosen: number | null | undefined) {
  const weeks = [6, 8, 10, 12];
  if (chosen != null && !weeks.includes(chosen)) weeks.push(chosen);
  return [
    ...weeks.sort((a, b) => a - b).map((n) => ({ weeks: n, label: `${n} weeks` })),
    { weeks: null, label: 'Automatic' },
  ];
}
/** The block's phases in order with their weeks; with no length, the most each one can run. */
export function blockPhases(weeks: number | null | undefined) {
  const total = blockPhaseWeeks(weeks) ? weeks! : BLOCK_WEEKS_MAX;
  const split = blockPhaseWeeks(total)!;
  const order = ['accumulation', 'intensification', 'realisation', 'deload'] as const;
  return { total, phases: order.map((phase) => ({ phase, weeks: split[phase] })) };
}
/** What `/api/generate-program` is asked. The block length is the program's own and is saved with it. */
export function generateRequest({ blockWeeks, ...inputs }: BuilderInputs) {
  return {
    ...inputs,
    ...(inputs.progressionMode === 'ai' ? { totalWeeks: blockWeeks ?? BLOCK_WEEKS_MAX } : {}),
    weeklyDays: sortedWeekDays(inputs.weeklyDays),
  };
}
/** Each phase's cycles, by its place, with the phase set fitted to the length asked for (#5366). */
export function fittedPhaseCycles(
  phases: GeneratedProgram['phases'],
  totalWeeks: number,
): Record<string, number> {
  return Object.fromEntries(
    fitPhaseCycles(phases, totalWeeks).map((cycles, index) => [String(index), cycles]),
  );
}
export function reviewedProgram(
  original: GeneratedProgram,
  draft: ProgramDraft,
  library: LibraryExercise[],
  styles: SavedStyle[],
): GeneratedProgram {
  return GeneratedProgramSchema.parse({
    ...original,
    name: draft.name,
    sessions: draft.sessions.map((session) => ({
      name: session.name,
      icon: session.icon ?? '💪',
      exercises: session.exercises.map((exercise) => {
        const definition = library.find((item) => item.name === exercise.exerciseName);
        const previous = original.sessions
          .flatMap((item) => item.exercises)
          .find((item) => item.name === exercise.exerciseName);
        return {
          name: exercise.exerciseName,
          exerciseRole: exercise.exerciseRole ?? 'accessory',
          mainMuscles:
            definition?.muscles.filter((item) => item.role === 'main').map((item) => item.muscle) ??
            previous?.mainMuscles ??
            [],
          secondaryMuscles:
            definition?.muscles
              .filter((item) => item.role === 'secondary')
              .map((item) => item.muscle) ??
            previous?.secondaryMuscles ??
            [],
          progressionStyleId: exercise.styleId ?? undefined,
          progressionStyleName: styles.find((style) => style.id === exercise.styleId)?.name,
          clientId: exercise.id,
        };
      }),
    })),
  });
}
export function generatedDraft(
  program: GeneratedProgram,
  inputs: BuilderInputs,
  uuid: () => string,
): ProgramDraft {
  const slots = program.sessions.map((session) => ({
    exercises: session.exercises.map((exercise) => ({
      styleId: exercise.progressionStyleId,
      exerciseRole: exercise.exerciseRole,
    })),
  }));
  const sessions = program.sessions.map((session, index) => ({
    id: uuid(),
    name: session.name,
    icon: session.icon,
    position: index,
    timeBudgetMinutes: inputs.timePerSessionMinutes ?? 0,
    exercises: session.exercises.map((exercise, index) => ({
      id: uuid(),
      exerciseName: exercise.name,
      exerciseRole: exercise.exerciseRole,
      styleId: exercise.progressionStyleId ?? mostUsedStyleId(slots, exercise.exerciseRole),
      muscleGroups: [...exercise.mainMuscles, ...exercise.secondaryMuscles],
      position: index,
      supersetGroup: null,
    })),
  }));
  return {
    id: uuid(),
    name: program.name,
    isActive: true,
    sessions,
    phaseMode:
      inputs.progressionMode === 'linear'
        ? 'manual'
        : inputs.progressionMode === 'ai'
          ? 'ai_dynamic'
          : 'automatic',
    phaseSetId: inputs.progressionMode === 'phase' ? program.phaseSetId || null : null,
    sessionsPerCycle: sessions.length,
    // An AI-planned program repeats its blocks, so it has a block length and no end.
    ...(inputs.progressionMode === 'ai'
      ? { totalWeeks: null, blockWeeks: inputs.blockWeeks }
      : { totalWeeks: inputs.totalWeeks }),
    trainingGoal: inputs.goal,
    autoApplyPrescriptions: false,
    schedule:
      inputs.progressionMode === 'ai'
        ? null
        : inputs.scheduleType === 'rotation'
          ? { type: 'rotation', restAfterN: inputs.rotationRestAfterN }
          : {
              type: 'weekly',
              days: sortedWeekDays(inputs.weeklyDays).map((dayOfWeek, index) => ({
                dayOfWeek,
                sessionId: sessions[index % sessions.length].id,
              })),
            },
  };
}
/** Limits of `POST /api/exercise-estimates` (its Zod schema): a positive number up to 1000, 400 entries. */
export const MAX_STARTING_ONE_RM = 1000;
const MAX_ESTIMATE_ENTRIES = 400;
/** Main and secondary lifts of the reviewed program, once each: the lifts the web review step lists. */
export function startingOneRmExercises(review: ProgramDraft): string[] {
  const names = review.sessions.flatMap((session) =>
    session.exercises
      .filter((e) => e.exerciseRole === 'primary' || e.exerciseRole === 'secondary')
      .map((e) => e.exerciseName),
  );
  return [...new Set(names)];
}
/**
 * The body for `POST /api/exercise-estimates` from what was typed, in kg as the route stores it.
 * Blank, zero, non-numeric and over-limit values are no estimate; null when nothing is left to send.
 */
export function estimateRequestBody(typed: Record<string, string>, exercises: readonly string[]) {
  const entries = exercises.flatMap((exerciseName) => {
    const text = (typed[exerciseName] ?? '').trim().replace(',', '.');
    const estimated1rm = text ? Number(text) : 0;
    return Number.isFinite(estimated1rm) && estimated1rm > 0 && estimated1rm <= MAX_STARTING_ONE_RM
      ? [{ exerciseName: exerciseName.trim().slice(0, 200), estimated1rm }]
      : [];
  });
  return entries.length ? { entries: entries.slice(0, MAX_ESTIMATE_ENTRIES) } : null;
}
