// Stand-ins for what BaselinesScreen imports (#4349): the shared UI as plain elements, and the
// activity store as a recorder.
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const box = (tag: string, name: string) => ({ children }: Props) =>
  h(tag, { 'data-ui': name }, children);

export const Stack = box('div', 'Stack');
export const Card = box('section', 'Card');
export const AppText = box('div', 'AppText');
export const StableContent = box('div', 'StableContent');
export const Disclosure = () => null;
export const StatusIndicator = () => null;
export const BulletRow = ({ text }: Props) => h('li', null, text as string);
export const PageLayout = ({ children }: Props) => h('main', null, children);
export const ListRow = ({ title, onPress }: Props) =>
  h('button', { onClick: onPress as () => void }, title as string);
export const AppButton = ({ title, onPress }: Props) =>
  h('button', { onClick: onPress as () => void }, title as string);
export const KeyValueGrid = ({ rows }: { rows: { label: string; value: string }[] }) =>
  h('dl', null, rows.map((row) => h('div', { key: row.label }, `${row.label}: ${row.value}`)));
export const Sheet = ({ visible, title, children, footer, onClose }: Props) =>
  visible || (sim.holdClose && title)
    ? h(
        'aside',
        { 'data-title': title as string },
        h('button', { onClick: onClose as () => void }, 'Close'),
        children,
        footer as ReactNode,
      )
    : null;

export const sim = {
  starts: [] as unknown[][],
  session: null as object | null,
  tests: [] as unknown[],
  /** Set when the read failed and nothing is saved: no data, an error. */
  readError: null as string | null,
  /** The words a refused start left behind, until the screen clears them. */
  actionError: null as string | null,
  /** Keeps a closing sheet on screen, as the real one is for the length of its animation. */
  holdClose: false,
};
export const useWorkoutResource = () => ({
  data: sim.readError ? null : { fitnessTests: sim.tests },
  loading: false,
  connected: true,
  error: sim.readError,
  refresh() {},
});
export const useWorkoutAction = () => ({
  busy: false,
  error: sim.actionError,
  clear: () => {
    sim.actionError = null;
  },
  run: async (work: () => Promise<unknown>) => {
    await work();
    return true;
  },
});
export const useActivities = () => ({
  ready: true,
  syncing: false,
  error: null,
  session: sim.session,
  tests: [],
  store: {
    start: async (...args: unknown[]) => void sim.starts.push(args),
    sync: async () => {},
  },
});
export const randomUUID = () => '40000000-0000-4000-8000-000000000002';
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
