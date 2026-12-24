// #4995: plain-DOM stand-ins for what the friend list, the friends panel and the vial sheet import. A Stack
// keeps its direction and flex as data, which is what the row fix is about: react-dom does no layout.
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, any>;
export const control = {
  /** Every friend change that reached the server, as "kind id". */
  changes: [] as string[],
  fail: false,
  challengesOn: true,
  reads: {} as Record<string, unknown>,
};
export const reset = () => {
  control.changes = [];
  control.fail = false;
  control.challengesOn = true;
  control.reads = {};
};

const none = () => null;
const box = ({ children }: Props) => h('div', null, children);
export const Stack = ({ children, direction, style }: Props) => h('div', { 'data-direction': direction, 'data-flex': style?.flex }, children);
export const AppText = ({ children }: Props) => h('p', null, children);
export const Card = box, Grid = box, StableContent = box, Disclosure = box, TouchSurface = box, Pressable = box;
export const Avatar = none, Badge = none, Icon = none, TextField = none, DateField = none, StatusIndicator = none, SegmentedControl = none;
export const ListRow = ({ title, onPress }: Props) => h('div', { 'data-row': title, onClick: () => onPress?.() }, title);
export const AppButton = ({ title, onPress, disabled }: Props) => h('button', { disabled, onClick: () => onPress?.() }, title);
export const IconButton = ({ label, onPress, disabled }: Props) => h('button', { disabled, 'aria-label': label, onClick: () => onPress?.() }, label);
export const Sheet = ({ visible, title, children, footer }: Props) => (visible ? h('section', { 'data-sheet': title }, children, footer) : null);
export const ConfirmationCard = ({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel }: Props) =>
  h('div', { 'data-confirm': title }, h('p', null, message), h('button', { onClick: () => onConfirm() }, confirmLabel), h('button', { onClick: () => onCancel() }, cancelLabel));
export const Notice = ({ title, message }: Props) => h('p', { role: 'alert' }, `${title}: ${message}`);
export const StateCard = ({ title, message, action, onAction }: Props): ReactNode =>
  h('section', null, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);

export const useTheme = () => ({ theme: { spacing: { xs: 4, md: 12, lg: 16 }, sizes: { touchTarget: 48 }, colors: { border: '#000', raised: '#111', brand: '#0af' }, friends: { purple: '#90f', gold: '#fc0' } } });
export const useTrialGateQuiet = () => (control.challengesOn ? 'on' : 'off');
export const StartChallengeSheet = none, YourCode = none, ManageFriendsSheet = none, VialResponses = none;
export const useWorkoutDraft = () => ({ resources: {}, value: { value: '' }, setValue: () => {}, ready: true, error: null });
// The real hook, so an error kept from one action to the next is seen here too.
export { useWorkoutAction } from '../../src/features/workouts/data/useWorkoutAction.ts';
export class SocialActions {
  async change(kind: string, value: string) {
    if (control.fail) throw new Error('No answer');
    control.changes.push(`${kind} ${value}`);
    return null;
  }
}
export const useTrialSurfaceGate = () => useTrialGateQuiet();
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
