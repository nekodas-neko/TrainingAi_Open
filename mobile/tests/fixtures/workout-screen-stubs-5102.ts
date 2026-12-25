// Stand-ins for everything around the real WorkoutScreen (#5102): the UI kit, the account's
// providers and the cards it does not draw when there is no program.
export const given: { catalog: unknown; secondary: string | undefined | null } = {
  catalog: null,
  secondary: null,
};
export const StateCard = ({ secondaryAction }: { secondaryAction?: string }) => {
  given.secondary = secondaryAction;
  return null;
};
export const PageLayout = ({ children }: { children?: unknown }) => children;
const nothing = () => null;
export const Stack = nothing;
export const IconButton = nothing;
export const Carousel = nothing;
export const HubCard = nothing;
export const Notice = nothing;
export const SessionSelectionCard = nothing;
export const TrainingSyncNotice = nothing;
export const SignInCard = nothing;
export const useTheme = () => ({ theme: { spacing: { lg: 16, sm: 8 }, sizes: { workoutLift: 0 } } });
export const useWorkoutContext = () => ({ catalog: given.catalog, signedIn: true, status: 'ready' });
export const useWorkoutJournal = () => ({ data: { workouts: [] } });
export const useTrainingSync = () => ({ operations: [], ready: true });
