import type { WorkoutJournalStore } from './WorkoutJournalStore.ts';
import type { JournalState } from './WorkoutJournalStore.ts';
import type { WorkoutRecord } from './workout.ts';

// What the always-mounted readers take from the journal (#4388). Each returns a reference that is
// the same until the part it reads changes, which `useJournalSelector` needs.

/** Every workout on this phone: the widget, the alerts and calendar, and Home's lists. */
export const selectWorkouts = (state: JournalState) => state.data.workouts;
/** Whether the saved workouts have been read yet. */
export const selectJournalReady = (state: JournalState) => state.ready;
/** The workout being logged, or null. Its object is replaced whenever a set in it changes. */
export const selectActiveWorkout = (state: JournalState): WorkoutRecord | null =>
  state.data.workouts.find((workout) => workout.status === 'active') ?? null;
/** The active workout once the journal is ready, else null: nothing is started from an unread journal. */
export const selectReadyActiveWorkout = (state: JournalState): WorkoutRecord | null =>
  state.ready ? selectActiveWorkout(state) : null;

// The logging screen's readers (#4777): each takes one flag, or the controller, so a publish of
// another flag leaves it alone. Primitives compare by value, so these are stable as they stand.
/** Whether a journal write is in flight: disables the set controls. */
export const selectBusy = (state: JournalState) => state.busy;
/** The save indicator: 'saved', 'saving' or 'error'. */
export const selectSaveStatus = (state: JournalState) => state.saveStatus;
/** The save notice's text, or null. */
export const selectMessage = (state: JournalState) => state.message;
/** The controller alone: it never changes while the account stays. */
export const selectController = (_state: JournalState, controller: WorkoutJournalStore | null) =>
  controller;
