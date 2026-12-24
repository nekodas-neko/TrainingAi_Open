import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pictureInPicture } from '../../../integrations/pip/platform';
import type { PictureInPicture } from '../../../integrations/pip/types';
import type { WorkoutStatusPayload } from '../../../integrations/workout-status/types';
import type { WorkoutJournalStore } from '../logging/WorkoutJournalStore';
import type { WorkoutRecord } from '../logging/workout';
import { workoutStatusFor } from '../status/workout-status';
import { pipCommand, pipPhaseFor, type PipAction } from './pip';
import { effortQuestionWindow } from '../logging/effort';
import { pipHeartColor } from './pip-accent';

export type PipHeartRate = NonNullable<WorkoutStatusPayload['hr']>;
/** At most one heart-rate update a second reaches the window (#3266). */
export const HR_PUSH_MS = 1_000;

/**
 * Tells the module what the workout screen shows. Sends only on change, and "idle" once closed:
 * after that a Home press anywhere never opens the window (#2908). One payload feeds the window and
 * the notification, so the two cannot disagree; the strap's reading rides on the window's copy
 * alone, throttled, since a reading a second is not a status change the notification should post.
 */
export function createPipReporter(
  native: Pick<PictureInPicture, 'setPhase'> | null,
  now: () => number = Date.now,
  accent: string | null = null,
  /**
   * #3745: the window is open and showing the question. `setId` is null for the last set's, which
   * asks about the lift on the exercise summary.
   */
  onEffortAsked: (exerciseId: string, setId: string | null) => void = () => {},
  /** Whether the app is in the window already, when the reporter is made. */
  windowOpen = false,
) {
  let last: string | null = null;
  let closed = false;
  let workout: WorkoutRecord | null = null;
  let hr: PipHeartRate | null = null;
  let hrSentAt = 0;
  let markedOn: WorkoutRecord | null = null;
  function send() {
    if (closed || !native || !workout) return;
    const phase = pipPhaseFor(workout);
    const status = workoutStatusFor(workout);
    const asked = effortQuestionWindow(workout, now());
    if (asked) {
      const exercise = workout.exercises.find((x) => x.id === asked.exerciseId);
      const setId = workout.rest?.lastSet ? null : asked.setId;
      const shown =
        setId === null
          ? exercise?.effortShown
          : exercise?.sets.find((x) => x.id === setId)?.effortShown;
      // Sent while the app is on screen too, where only the screen knows what was in view.
      // Once per change to the workout: a save that failed is not retried by the strap's readings.
      if (windowOpen && !shown && markedOn !== workout) {
        markedOn = workout;
        onEffortAsked(asked.exerciseId, setId);
      }
    }
    const askedExercise = asked && workout.exercises.find((x) => x.id === asked.exerciseId);
    const withHr = status && {
      ...status,
      hr,
      effortAsk: asked && {
        until: asked.until,
        answer: asked.answer,
        // #4155: in a superset the window says which of the two lifts it asks about.
        ...(askedExercise?.supersetGroup == null ? {} : { name: askedExercise.name }),
      },
      accent,
      heartColor: pipHeartColor,
    };
    const key = JSON.stringify([phase, withHr]);
    if (key === last) return;
    last = key;
    native.setPhase(phase, withHr);
  }
  return {
    update(next: WorkoutRecord) {
      workout = next;
      send();
    },
    /** The app entered or left the window: entering it puts the question in front of the lifter. */
    setWindowOpen(open: boolean) {
      if (open === windowOpen) return;
      windowOpen = open;
      send();
    },
    /** The app's accent changed: the window redraws in it, on the same reporter. */
    setAccent(next: string | null) {
      if (next === accent) return;
      accent = next;
      send();
    },
    /** The strap's latest reading, or null when there is none to show. */
    heartRate(next: PipHeartRate | null) {
      if (next === null) {
        if (hr === null) return;
        hr = null;
        send();
        return;
      }
      // A reading inside the last second waits for the next one; nothing here sets a timer, as
      // none would fire while the app is in the window.
      if (hr !== null && now() - hrSentAt < HR_PUSH_MS) return;
      hr = next;
      hrSentAt = now();
      send();
    },
    close() {
      if (closed) return;
      closed = true;
      native?.setPhase('idle', null);
    },
  };
}

/**
 * The workout screen's half of picture-in-picture: its phase, and the window's buttons. Returns the
 * reporter, which the strap's heart-rate reader feeds (`PipHeartRate`).
 */
export function useWorkoutPip(
  workout: WorkoutRecord,
  controller: WorkoutJournalStore,
  /** The app's accent for the always-dark window (`pipAccent`); null keeps the window's own. */
  accent: string | null = null,
  /** Whether the app is in the window as the screen opens; `onModeChange` says so afterwards. */
  inWindow: () => boolean = () => false,
) {
  const latest = useRef({ workout, controller });
  latest.current = { workout, controller };
  // One reporter for the workout. A new one per accent let the old one's cleanup send "idle" after
  // the new one had sent the phase, which its own unchanged key then never resent.
  const [reporter] = useState(() =>
    createPipReporter(
      pictureInPicture,
      Date.now,
      accent,
      (exerciseId, setId) => {
        const { controller: journal, workout: open } = latest.current;
        void (setId === null
          ? journal.showEffort(open.id, [exerciseId])
          : journal.showSetEffort(open.id, exerciseId, setId));
      },
      inWindow(),
    ),
  );
  // A layout effect runs inside the commit, so a change made from a window button reaches the
  // native view without waiting on JS timers, which are paused while the app is in PiP.
  useLayoutEffect(() => reporter.setAccent(accent), [reporter, accent]);
  useLayoutEffect(() => reporter.update(workout), [reporter, workout]);
  useEffect(() => () => reporter.close(), [reporter]);
  useEffect(() => {
    const mode = pictureInPicture?.addListener('onModeChange', (event) =>
      reporter.setWindowOpen(event.active),
    );
    const subscription = pictureInPicture?.addListener('onAction', (event) =>
      runPipAction(latest.current.workout, latest.current.controller, event.action),
    );
    return () => {
      mode?.remove();
      subscription?.remove();
    };
  }, [reporter]);
  return reporter;
}

/**
 * How long after an answer the window's other buttons do nothing: they take the answers' places at
 * once, so a second quick tap would otherwise land on Start set.
 */
export const AFTER_ANSWER_MS = 1_000;
const answeredAt = new WeakMap<object, number>();

export function runPipAction(
  workout: WorkoutRecord,
  controller: Pick<
    WorkoutJournalStore,
    | 'updateSet'
    | 'recordSet'
    | 'startSet'
    | 'advanceExercise'
    | 'showSession'
    | 'pause'
    | 'resume'
    | 'answerSetEffort'
  >,
  action: PipAction,
  now: number = Date.now(),
) {
  const command = pipCommand(workout, action, now);
  if (!command) return;
  if (command.type === 'effort') {
    answeredAt.set(controller, now);
    void controller.answerSetEffort(
      workout.id,
      command.exerciseId,
      command.setId,
      command.value,
    );
    return;
  }
  if (now - (answeredAt.get(controller) ?? -Infinity) < AFTER_ANSWER_MS) return;
  if (command.type === 'pause') void controller.pause(workout.id);
  else if (command.type === 'resume') void controller.resume(workout.id);
  else if (command.type === 'reps')
    controller.updateSet(workout.id, command.exerciseId, command.setId, 'reps', command.value);
  else if (command.type === 'record')
    void controller.recordSet(workout.id, command.exerciseId, command.setId, {
      writeFirst: true,
    });
  else if (command.type === 'start')
    void controller.startSet(workout.id, command.exerciseId, command.setId, { writeFirst: true });
  else if (command.type === 'session') void controller.showSession(workout.id);
  else void controller.advanceExercise(workout.id);
}
