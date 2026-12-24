// Plain-DOM stand-ins for the shared UI and the two Coach contexts, so History → Changes and the applied
// row in the chat render with react-dom and their Undo can be pressed (#5123).
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const box = ({ children }: Props) => h('div', null, children);
export const Stack = box;
export const Card = box;
export const Section = box;
export const AppText = ({ children }: Props) => h('p', null, children);
export const AppButton = ({ title, onPress }: Props) =>
  h('button', { onClick: onPress as () => void }, title as string);
export const ListRow = ({ title, subtitle, trailing }: Props) =>
  h('div', null, title as string, ' ', subtitle as string, trailing as ReactNode);
export const Icon = () => null;
export const Skeleton = () => null;
export const StatusIndicator = () => null;
export const MarkdownText = box;
export const useTheme = () => ({ theme: {} });
export const CoachWidget = () => null;
export const ChartPart = () => null;

export const answer: { undo: (id: string) => Promise<boolean> } = { undo: async () => true };
export const useCoach = () => ({ actions: { undo: (id: string) => answer.undo(id) } });
export const change = {
  id: '94000000-0000-4000-8000-000000000090',
  summary: 'Made-up Press: one plate lighter next time',
  appliedAt: '2030-01-01T00:00:00.000Z',
  undoneAt: null,
  undoGone: undefined as string | undefined,
};
const history = {
  data: { changes: [change], threads: [] },
  loading: false,
  refreshing: false,
  error: null,
  refresh: () => {},
  resources: null,
};
export const useWorkoutResource = () => history;
