// #4877: plain-DOM stand-ins for what the send-a-program screens draw, over the app's real data layer.
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, any>;
export const control = { undo: [] as string[], reader: null as null | { origin: string; userId: string } };

const box = ({ children, accessible, accessibilityLabel }: Props) =>
  h('div', accessible ? { 'aria-label': accessibilityLabel } : null, children);
const none = () => null;
export const Stack = box, Card = box, Grid = box, StableContent = box;
export const AppText = ({ children }: Props) => h('p', null, children);
export const Avatar = none, Badge = none, Icon = none, ProgressBar = none, StatusIndicator = none, Skeleton = () => h('p', null, '(skeleton)');
export const AppButton = ({ title, onPress, disabled, busy, accessibilityLabel }: Props) =>
  h('button', { disabled: disabled || busy, 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, title);
export const IconButton = ({ label, onPress }: Props) => h('button', { 'aria-label': label, onClick: () => onPress?.() });
export const ListRow = ({ title, subtitle, onPress, disabled, accessibilityLabel }: Props) =>
  h(
    'button',
    { disabled: disabled ?? !onPress, 'aria-label': accessibilityLabel ?? title, onClick: () => onPress?.() },
    h('span', null, title),
    h('span', null, subtitle),
  );
export const Notice = ({ message }: Props) => h('p', { role: 'alert' }, message);
export const StateCard = ({ title, message, action, onAction }: Props) =>
  h('div', null, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);
export const Sheet = ({ visible, title, children }: Props) =>
  visible ? h('section', { 'data-sheet': true }, h('h2', null, title), children) : null;
export const ConfirmationCard = ({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel, busy }: Props) =>
  h(
    'div',
    null,
    h('h2', null, title),
    h('p', null, message),
    h('button', { disabled: busy, onClick: () => onConfirm() }, confirmLabel),
    h('button', { onClick: () => onCancel() }, cancelLabel),
  );
export const PageLayout = ({ title, children, onBack }: Props) =>
  h('main', null, h('h1', null, title), h('button', { 'aria-label': 'Back', onClick: () => onBack?.() }), children);
export const Disclosure = ({ title, subtitle, trailing, children }: Props) =>
  h('div', { 'data-row': title }, h('p', null, title), h('p', null, subtitle), trailing, children);

export const useTheme = () => ({
  theme: {
    spacing: { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
    sizes: { touchTarget: 48, weekVolumeChart: 100, scoreChip: 64 },
    colors: { border: '#000' },
    status: { warning: '#000' },
  },
});

// The provider's own platform pieces.
export const useAccountContext = () => ({ dataReader: control.reader });
// What this account keeps outside the resource layer, where "what I sent" lives.
export const kept = new Map<string, string>();
const scoped = {
  get: async (k: string) => kept.get(k) ?? null,
  set: async (k: string, v: string) => void kept.set(k, v),
  remove: async (k: string) => void kept.delete(k),
  keys: async () => [...kept.keys()],
};
export const useLocalStorage = () => ({ account: () => scoped });
export const useTrialGateQuiet = () => 'on';
export const useWorkoutContext = () => ({ timezone: 'UTC', invalidate: () => {} });
export const randomUUID = () => '00000000-0000-4000-8000-000000000000';
export const onResume = () => ({ remove() {} });
export const useConnectivityProbe = () => {};

// What the profile and the Programs screen draw that this feature does not.
export const useTrialSurfaceGate = () => 'off';
export const useFriendMeals = () => ({ meals: [], status: 'ready' });
export const FriendWeekCard = box;
export const InviteCard = none;
export const WorkoutLayout = ({ children }: Props): ReactNode => h('main', null, children);
export const ResourceStatus = none, TrainingSyncNotice = none, WorkoutReviewSheet = none, ProgramEditor = none, StyleEditor = none, PhaseEditor = none;
export const useUndo = () => ({
  perform: async (action: { label: string; apply: () => Promise<unknown> }) => {
    control.undo.push(action.label);
    await action.apply();
    return true;
  },
});
