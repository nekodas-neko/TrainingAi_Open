// Stand-ins for what the Workout tab's card, the session screen and Home's card import, so all three and
// the hook under them are the real ones over a real workout journal (#5309). `world` is what a test sets.
import { createElement as h, type ReactNode } from 'react';
import type { SessionPreview, WorkoutCatalog } from '../../src/features/workouts/catalog.ts';
import type { WorkoutJournalStore } from '../../src/features/workouts/logging/WorkoutJournalStore.ts';

type Props = Record<string, any> & { children?: ReactNode };
export const world = {
  journal: null as unknown as WorkoutJournalStore,
  catalog: null as unknown as WorkoutCatalog,
  served: undefined as SessionPreview | undefined,
  /** What the screen handed to Start and to its exercise list. */
  started: undefined as SessionPreview | undefined,
  listed: [] as SessionPreview['exercises'],
  /** Opens a lift's sheet, and what the sheet was handed. */
  open: (_exercise: SessionPreview['exercises'][number]) => {},
  sheet: undefined as SessionPreview['exercises'][number] | undefined,
};

const box = ({ children }: Props) => h('div', null, children);
export const Stack = box;
export const Card = box;
export const AppText = ({ children }: Props) => h('p', null, children);
export const AppButton = ({ title }: Props) => h('button', null, title as string);
export const IconButton = () => null;
export const Badge = () => null;
export const Notice = () => null;
export const Sheet = ({ visible, children }: Props) => (visible ? h('div', null, children) : null);
export const StateCard = () => null;
export const Icon = () => null;
export const Skeleton = () => null;
export const StatusIndicator = () => null;
export const SwipeReveal = box;
export const Pressable = box;
export const ExpanderRow = () => null;
export const EnergyBattery = () => null;
export const ENERGY_LEVELS = {};
export const MuscleMap = () => null;
export const CompletionStamp = () => null;
const proxy: any = new Proxy({}, { get: () => new Proxy({}, { get: () => 8 }) });
export const useTheme = () => ({ theme: proxy });
export const accentHeadingColor = () => '#000';

export const useWorkoutContext = () => ({ catalog: world.catalog, timezone: 'Australia/Brisbane', signedIn: true, status: 'ready', notice: null });
export const useWorkoutJournal = () => world.journal.getSnapshot();
export const useJournalSelector = (select: (state: unknown) => unknown) => select(world.journal.getSnapshot());
export const useWeightUnits = () => ({});
export const useLocalOnlyWorkouts = () => [];
export const useWorkoutResource = () => ({ data: null, error: null });
export const useSessionPreparation = () => ({
  session: world.served, action: {}, current: {}, deloadLoading: false, parseError: null, asSent: undefined,
});
export const useBreakChoice = () => ({ lighter: false, change() {} });
export const useHealthClock = () => ({ today: '2026-03-25', timezone: 'Australia/Brisbane' });
export const useHome = () => ({
  restDays: {}, errors: {}, markers: {}, preferences: {}, store: null,
  mood: { energyLevel: 'good', soreMuscles: [], bodyState: [] },
});
export const useAfterBreak = () => ({ days: null, trained: false });
export const failureNotice = (message: string) => message;

export const StartWorkoutCard = ({ session }: { session: SessionPreview }) => {
  world.started = session;
  return null;
};
export const SessionExerciseList = ({ exercises, onSelect }: {
  exercises: SessionPreview['exercises'];
  onSelect: typeof world.open;
}) => {
  world.listed = exercises;
  world.open = onSelect;
  return null;
};
export const WorkoutLayout = ({ detail, children, footer }: Props) =>
  h('div', null, h('p', null, detail as string), children, footer as ReactNode);
export const SignInCard = () => null;
export const LiftCoachMenu = () => null;
export const ExercisePreviewCard = ({ exercise }: { exercise: SessionPreview['exercises'][number] }) => {
  world.sheet = exercise;
  return null;
};
export const ExerciseHistory = () => null;
export const PrescriptionControls = () => null;
export const DeloadStrip = () => null;
export const ChangeTodayButton = () => null;
export const SessionGlyph = () => null;
export const RecoveryRow = () => null;
