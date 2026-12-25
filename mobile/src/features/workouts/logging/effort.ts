import {
  DEFAULT_EFFORT_VS_PLAN,
  type EffortVsPlan,
  type ExerciseEffort,
} from '@trainingai/shared/workout/effort-vs-plan';
import type { WorkoutExercise, WorkoutRecord, WorkoutSet } from './workout.ts';
import { isNoProgram } from './workout.ts';
import { formatSetLoad } from './targets.ts';

// #3745: "how did this exercise feel?", asked once per exercise on the rest card after its last
// set. The question starts on As expected (owner, 20 Nov), stored as `default` until a tap makes it
// `tapped`. An exercise left before its last set, or a workout abandoned with the question still
// open, stores nothing. #4061: a tapped Easier or Harder is the plan's effort signal in place of rated
// RPE (the set card no longer has an RPE row), read server-side when the next plan for this session
// type is made. A default (untouched) answer is not read.
// #4155: the question is asked after every set. A set before the last keeps its own answer on the
// set; the last set's answer is the lift's, so the plan reads what it always did.

/** The three answers as they are offered and shown back. */
export const EFFORT_ANSWER_LABELS: Record<EffortVsPlan, string> = {
  [-1]: 'Easier',
  0: 'As expected',
  1: 'Harder',
};

/** How long the picture-in-picture window offers the three answers, from the rest's start. */
export const EFFORT_PIP_MS = 20_000;

const finished = (exercise: WorkoutExercise) =>
  exercise.sets.every((set) => set.completedAt !== null);

/**
 * Whether this workout asks how a set felt. The one place that decides it, for the rest screen, the
 * summary, the window and the set sheet: a workout that should not be asked (an empty one, #5102)
 * says no here.
 */
export function workoutAsksEffort(workout: WorkoutRecord): boolean {
  // #5102: "easier or harder than planned" has no meaning with no plan.
  return !isNoProgram(workout);
}

/** The exercises one rest card asks about: the exercise, and its finished superset partners. */
export function effortQuestionExercises(
  workout: WorkoutRecord,
  exerciseId: string,
): WorkoutExercise[] {
  const exercise = workout.exercises.find((x) => x.id === exerciseId);
  if (!workoutAsksEffort(workout) || !exercise || !finished(exercise)) return [];
  if (exercise.supersetGroup == null) return [exercise];
  return workout.exercises.filter(
    (x) =>
      x.id === exercise.id ||
      (x.supersetGroup === exercise.supersetGroup &&
        !x.retired &&
        !x.skipped &&
        x.relogOf === exercise.relogOf &&
        finished(x)),
  );
}

/** The rest card has opened: each exercise it asks about starts on As expected, unless answered. */
export function askEffort(workout: WorkoutRecord, exerciseId: string): WorkoutRecord {
  const asked = new Set(effortQuestionExercises(workout, exerciseId).map((x) => x.id));
  if (!asked.size) return workout;
  return {
    ...workout,
    exercises: workout.exercises.map((exercise) =>
      asked.has(exercise.id) && exercise.effortVsPlan === null
        ? { ...exercise, effortVsPlan: DEFAULT_EFFORT_VS_PLAN, effortSource: 'default' as const }
        : exercise,
    ),
  };
}

/** The lifter's tap, on the rest card or in the window. Only a finished exercise takes one. */
export function answerEffort(
  workout: WorkoutRecord,
  exerciseId: string,
  vsPlan: EffortVsPlan,
): WorkoutRecord {
  if (workout.status !== 'active') {
    throw new Error('This workout is already finished.');
  }
  if (vsPlan !== -1 && vsPlan !== 0 && vsPlan !== 1) {
    throw new Error('Choose easier, as expected or harder.');
  }
  const exercise = workout.exercises.find((x) => x.id === exerciseId);
  if (!exercise || !finished(exercise)) {
    throw new Error('Finish the exercise before saying how it felt.');
  }
  return replaceExercise(workout, exerciseId, (x) => ({
    ...markSet(x, x.sets.at(-1)!.id, { effortShown: x.sets.at(-1)!.effortShown ?? 'card' }),
    effortVsPlan: vsPlan,
    effortSource: 'tapped' as const,
  }));
}

/** The set whose answer is the lift's: the last one of a finished lift that was not swapped out. */
const carriesLiftAnswer = (exercise: WorkoutExercise, setId: string) =>
  !exercise.retired && finished(exercise) && exercise.sets.at(-1)!.id === setId;

function replaceExercise(
  workout: WorkoutRecord,
  exerciseId: string,
  update: (exercise: WorkoutExercise) => WorkoutExercise,
): WorkoutRecord {
  return {
    ...workout,
    exercises: workout.exercises.map((x) => (x.id === exerciseId ? update(x) : x)),
  };
}

const markSet = (exercise: WorkoutExercise, setId: string, patch: Partial<WorkoutSet>) => ({
  ...exercise,
  sets: exercise.sets.map((set) => (set.id === setId ? { ...set, ...patch } : set)),
});

/** A set's answer, if the lifter tapped one. */
export function tappedSetEffort(
  exercise: WorkoutExercise,
  set: WorkoutSet,
): EffortVsPlan | null {
  if (carriesLiftAnswer(exercise, set.id)) {
    return exercise.effortSource === 'tapped' ? exercise.effortVsPlan : null;
  }
  return set.effort ?? null;
}

/**
 * The set a rest between sets asks about: the one just recorded, which in a superset may be the
 * partner of the exercise on screen. The last set's rest is the exercise summary, which asks itself.
 */
export function restEffortQuestion(
  workout: WorkoutRecord,
): { exercise: WorkoutExercise; set: WorkoutSet } | null {
  const rest = workout.rest;
  if (workout.status !== 'active' || !rest || rest.lastSet || workout.runningSet) return null;
  if (!workoutAsksEffort(workout)) return null;
  if (workout.flow?.stage !== 'exercise') return null;
  const exercise = workout.exercises.find((x) => x.id === rest.exerciseId);
  const set = exercise?.sets.find((x) => x.id === rest.setId);
  return exercise && set?.completedAt != null ? { exercise, set } : null;
}

/** The rest screen's question about one set, and the line under its buttons. */
export function restEffortCopy(exercise: WorkoutExercise, set: WorkoutSet) {
  const number = exercise.sets.indexOf(set) + 1;
  const of = exercise.supersetGroup == null ? '' : ` of ${exercise.name}`;
  const load = formatSetLoad(exercise, set);
  const weighted = exercise.exerciseType === 'weighted' || Number(set.weight) !== 0;
  const planned = set.planned?.reps;
  const saved = `Saved with ${weighted ? load.replace(' reps', '') : load}${
    planned != null && planned !== Number(set.reps) ? ` (planned ${planned})` : ''
  }.`;
  const felt = tappedSetEffort(exercise, set);
  return {
    title: `How did set ${number}${of} feel`,
    note:
      felt === null
        ? `Stays on ${EFFORT_ANSWER_LABELS[0]} if you do not tap. ${saved}`
        : `You said ${EFFORT_ANSWER_LABELS[felt]}. ${saved}`,
  };
}

/** Marks a set's question as seen on a rest between sets, or in the window over one. */
export function showSetEffort(
  workout: WorkoutRecord,
  exerciseId: string,
  setId: string,
): WorkoutRecord {
  const exercise = workout.exercises.find((x) => x.id === exerciseId);
  const set = exercise?.sets.find((x) => x.id === setId);
  if (!exercise || set?.completedAt == null || set.effortShown) return workout;
  return replaceExercise(workout, exerciseId, (x) => {
    const marked = markSet(x, setId, { effortShown: 'rest' });
    // A superset lift can finish while its partner has sets left: its question is the lift's.
    if (!carriesLiftAnswer(x, setId)) return marked;
    return {
      ...marked,
      effortShown: true,
      effortVsPlan: x.effortVsPlan ?? DEFAULT_EFFORT_VS_PLAN,
      effortSource: x.effortSource ?? ('default' as const),
    };
  });
}

/** The lifter's tap for one set, open until the lift is done. */
export function answerSetEffort(
  workout: WorkoutRecord,
  exerciseId: string,
  setId: string,
  vsPlan: EffortVsPlan,
): WorkoutRecord {
  if (workout.status !== 'active') {
    throw new Error('This workout is already finished.');
  }
  const exercise = workout.exercises.find((x) => x.id === exerciseId);
  const set = exercise?.sets.find((x) => x.id === setId);
  if (!exercise || set?.completedAt == null) {
    throw new Error('Record the set before saying how it felt.');
  }
  if (carriesLiftAnswer(exercise, setId)) return answerEffort(workout, exerciseId, vsPlan);
  if (vsPlan !== -1 && vsPlan !== 0 && vsPlan !== 1) {
    throw new Error('Choose easier, as expected or harder.');
  }
  if (finished(exercise)) {
    throw new Error('This exercise is done.');
  }
  return replaceExercise(workout, exerciseId, (x) => markSet(x, setId, { effort: vsPlan }));
}

/** The summary's questions: not the superset partner already asked on a rest between sets. */
export function summaryEffortQuestions(
  workout: WorkoutRecord,
  exerciseId: string,
): WorkoutExercise[] {
  return effortQuestionExercises(workout, exerciseId).filter(
    (x) => x.id === exerciseId || x.sets.at(-1)!.effortShown !== 'rest',
  );
}

/** The rest card's questions not yet marked seen, for the screen to mark once it is on screen. */
export function unseenEffortQuestions(workout: WorkoutRecord): string[] {
  if (workout.status !== 'active' || workout.flow?.stage !== 'summary') return [];
  return effortQuestionExercises(workout, workout.flow.exerciseId)
    .filter((x) => !x.effortShown)
    .map((x) => x.id);
}

/** Marks the questions about these exercises as seen: on the rest card, or in the window. */
export function showEffort(workout: WorkoutRecord, exerciseIds: readonly string[]): WorkoutRecord {
  const ids = new Set(exerciseIds);
  if (!workout.exercises.some((x) => ids.has(x.id) && !x.effortShown)) return workout;
  return {
    ...workout,
    exercises: workout.exercises.map((x) => {
      if (!ids.has(x.id) || x.effortShown) return x;
      const last = x.sets.at(-1)!;
      return {
        ...markSet(x, last.id, { effortShown: last.effortShown ?? 'card' }),
        effortShown: true,
      };
    }),
  };
}

/** Clears the open rest card's untouched defaults, except those `keep` names. */
function openDefaults(workout: WorkoutRecord, keep: (exercise: WorkoutExercise) => boolean) {
  if (workout.flow?.stage !== 'summary') return workout;
  const open = new Set(effortQuestionExercises(workout, workout.flow.exerciseId).map((x) => x.id));
  return clearDefaults(workout, (x) => open.has(x.id) && !keep(x));
}

function clearDefaults(workout: WorkoutRecord, clear: (exercise: WorkoutExercise) => boolean) {
  if (!workout.exercises.some((x) => x.effortSource === 'default' && clear(x))) return workout;
  return {
    ...workout,
    exercises: workout.exercises.map((exercise) =>
      exercise.effortSource === 'default' && clear(exercise)
        ? { ...exercise, effortVsPlan: null, effortSource: null }
        : exercise,
    ),
  };
}

/**
 * A workout saved from stale with a rest card still open: that card's untouched answers were never
 * moved on from, so they are dropped rather than uploaded as a default. A tap is kept.
 */
export function dropOpenDefaults(workout: WorkoutRecord): WorkoutRecord {
  const rest = workout.rest;
  if (!rest || rest.lastSet) return openDefaults(workout, () => false);
  // A rest between sets still open: its set's untouched answer was never moved on from either.
  const left = clearDefaults(
    workout,
    (x) => x.id === rest.exerciseId && carriesLiftAnswer(x, rest.setId),
  );
  return replaceExercise(left, rest.exerciseId, (x) => {
    const set = x.sets.find((s) => s.id === rest.setId);
    // A tapped answer keeps its mark: without one a lift with no other mark sends no list at all.
    return set && tappedSetEffort(x, set) === null
      ? markSet(x, set.id, { effortShown: undefined })
      : x;
  });
}

/**
 * The rest card is being left (Next, another exercise, the session, finish). A default stays only
 * where its question was on screen: a superset partner finished while the lifter was in the window,
 * which asks about one exercise, never saw its question, so it stores nothing.
 */
export function dropUnseenDefaults(workout: WorkoutRecord): WorkoutRecord {
  return openDefaults(workout, (x) => x.effortShown);
}

/** `dropUnseenDefaults` for a change that has left `before`'s rest card for `after`. */
export function settleLeftEffort(before: WorkoutRecord, after: WorkoutRecord): WorkoutRecord {
  if (before.flow?.stage !== 'summary') return after;
  const stays =
    after.status === 'active' &&
    after.flow?.stage === 'summary' &&
    after.flow.exerciseId === before.flow.exerciseId;
  if (stays) return after;
  const open = new Set(
    effortQuestionExercises(before, before.flow.exerciseId)
      .filter((x) => !x.effortShown)
      .map((x) => x.id),
  );
  const left = clearDefaults(after, (x) => open.has(x.id));
  // A superset's Next can land on its partner's own rest card, which asks again on the same terms.
  return left.status === 'active' && left.flow?.stage === 'summary'
    ? askEffort(left, left.flow.exerciseId)
    : left;
}

/** What the upload carries: the answer of a finished exercise, else nothing. */
export function effortPayload(exercise: WorkoutExercise): ExerciseEffort | undefined {
  if (!finished(exercise) || exercise.effortVsPlan === null || exercise.effortSource === null) {
    return undefined;
  }
  return { vsPlan: exercise.effortVsPlan, source: exercise.effortSource };
}

/**
 * One entry per uploaded set: the tapped answer, `default` for a question left on As expected, null
 * for a set never asked. Nothing at all for a lift with no such mark, so it uploads as before.
 */
export function setEffortPayload(
  exercise: WorkoutExercise,
  sets: readonly WorkoutSet[],
): (ExerciseEffort | null)[] | undefined {
  if (!sets.some((set) => set.effortShown || set.effort !== undefined)) return undefined;
  const entries = sets.map((set): ExerciseEffort | null => {
    if (carriesLiftAnswer(exercise, set.id)) return effortPayload(exercise) ?? null;
    if (set.effort !== undefined) return { vsPlan: set.effort, source: 'tapped' };
    return set.effortShown ? { vsPlan: DEFAULT_EFFORT_VS_PLAN, source: 'default' } : null;
  });
  return entries.some(Boolean) ? entries : undefined;
}

/**
 * The window's three answer buttons: for the first `EFFORT_PIP_MS` of the rest after any set, until
 * the lifter taps one. Null otherwise.
 */
export function effortQuestionWindow(
  workout: WorkoutRecord | null,
  now: number,
): { exerciseId: string; setId: string; until: number; answer: EffortVsPlan } | null {
  if (!workout || workout.status !== 'active' || workout.pausedAt !== null) return null;
  if (!workoutAsksEffort(workout)) return null;
  const rest = workout.rest;
  if (!rest) return null;
  const until = rest.startedAt + EFFORT_PIP_MS;
  if (now >= until) return null;
  let exercise: WorkoutExercise | undefined;
  let set: WorkoutSet | undefined;
  if (rest.lastSet) {
    if (workout.flow?.stage !== 'summary') return null;
    exercise = workout.exercises.find((x) => x.id === workout.flow!.exerciseId);
    if (!exercise || !finished(exercise)) return null;
    set = exercise.sets.at(-1);
  } else {
    ({ exercise, set } = restEffortQuestion(workout) ?? {});
  }
  if (!exercise || !set || tappedSetEffort(exercise, set) !== null) return null;
  return {
    exerciseId: exercise.id,
    setId: set.id,
    until,
    answer: DEFAULT_EFFORT_VS_PLAN,
  };
}
