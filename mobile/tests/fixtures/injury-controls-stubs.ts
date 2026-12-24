// A DOM for the real InjuryControls: the data and journal providers, the UI kit and the
// substitution function are replaced, so a test can drive the resource state and count calls.
import { createElement as h, type ReactNode } from 'react';
import { injurySafeAlternatives as real } from '../../../packages/shared/src/workout/injury-substitution.ts';

type Props = {
  children?: ReactNode;
  title?: string;
  message?: string;
  subtitle?: string;
  visible?: boolean;
  onPress?: () => void;
};
export const mock = {
  injuries: { data: null as unknown, error: null as string | null },
  library: { data: null as unknown, error: null as string | null, loading: false },
  resourceCalls: [] as { name: string; enabled: boolean }[],
  substitutionCalls: 0,
};
export const injurySafeAlternatives: typeof real = (...args) => {
  mock.substitutionCalls++;
  return real(...args);
};
export const useWorkoutResource = (spec: { path?: string; key?: string }, enabled = true) => {
  const name = JSON.stringify(spec).includes('injur') ? 'injuries' : 'library';
  mock.resourceCalls.push({ name, enabled });
  return {
    loading: false,
    ...(name === 'injuries' ? mock.injuries : mock.library),
    refreshing: false,
    saved: false,
    refresh() {},
    resources: null,
    connected: true,
  };
};
export const useWorkoutJournal = () => ({ controller: null });
export const useJournalSelector = (select: (s: object, c: null) => unknown) =>
  select({ busy: false, message: null, saveStatus: "saved" }, null);
export const useWorkoutAction = () => ({ run: async () => true, busy: false, error: null });
export const AppButton = ({ title, onPress }: Props) => h('button', { onClick: onPress }, title);
export const AppText = ({ children }: Props) => h('span', null, children);
export const Card = ({ children }: Props) => h('div', null, children);
export const ListRow = ({ title, onPress }: Props) => h('button', { onClick: onPress }, title);
export const Notice = ({ title, message }: Props) => h('p', null, `${title}: ${message}`);
export const Sheet = ({ visible, children }: Props) => (visible ? h('div', { role: 'dialog' }, children) : null);
export const ResourceStatus = ({ state }: { state: { loading: boolean } }) =>
  h('section', null, state.loading ? 'Loading…' : 'unavailable');
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
