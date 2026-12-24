// What the REAL StartWorkoutCard imports, for a session whose saved copy is on offer (#5090).
export const asked = new Map<string, boolean>();
export const AppButton = ({ title, disabled }: { title: string; disabled?: boolean }) => {
  asked.set(title, !!disabled);
  return null;
};
export const Stack = ({ children }: { children?: unknown }) => children ?? null;
export const Card = Stack;
export const StateCard = () => null;
export const WorkoutSaveNotice = () => null;
export const StaleWorkoutCard = () => null;
export const useStaleWorkout = () => false;
export const useTheme = () => ({ theme: { anatomy: {} } });
export const useWorkoutJournal = () => ({
  ready: true, busy: false, savedFallbackFor: 's1', data: { workouts: [] }, controller: undefined,
});
