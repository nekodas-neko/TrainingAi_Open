// A DOM for the real ExerciseLibraryScreen: layout, pickers and data are stand-ins; the Picker
// records the `options` array it was given so a test can see whether it was rebuilt.
import { createElement as h, type ReactNode } from 'react';

type Props = { children?: ReactNode; title?: string; subtitle?: string; label?: string };
export const mock = {
  data: null as unknown,
  pickerOptions: {} as Record<string, unknown[][]>,
  rowRenders: 0,
};
export const useWorkoutResource = () => ({
  data: mock.data,
  loading: false,
  refreshing: false,
  saved: false,
  error: null,
  refresh() {},
});
const blank = () => ' ';
export const useLastSetLines = () => blank;
export const useTheme = () => ({ theme: { sizes: { timerRing: 10 }, spacing: { lg: 16, md: 12 } } });
export const WorkoutLayout = ({ children }: Props) => h('main', null, children);
export const ResourceStatus = () => null;
export const ExerciseHeading = () => null;
export const ExerciseHistory = () => null;
export const AppText = ({ children }: Props) => h('span', null, children);
export const Card = ({ children }: Props) => h('div', null, children);
export const IconButton = ({ label }: Props) => h('button', null, label);
export const MuscleMap = () => null;
export const Stack = ({ children }: Props) => h('div', null, children);
export const Sheet = () => null;
export const ListRow = ({ title }: Props) => {
  mock.rowRenders++;
  return h('button', null, title);
};
export const TextField = ({
  label,
  onChangeText,
}: {
  label: string;
  onChangeText: (value: string) => void;
}) => h('input', { 'aria-label': label, onChange: (e: { target: { value: string } }) => onChangeText(e.target.value) });
export const Picker = ({ label, options }: { label: string; options: { label: string }[] }) => {
  (mock.pickerOptions[label] ??= []).push(options);
  return h('div', { 'aria-label': label }, options.map((o) => o.label).join(','));
};
