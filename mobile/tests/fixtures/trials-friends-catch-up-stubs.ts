// #4845: plain-DOM stand-ins for the UI kit, the theme and the Trial providers, so the three friends catch-up screens render
// under react-dom. The reads are driven by `control`: one answer per route path, and a record of what was asked.
import { createElement as h, type ReactNode } from 'react';
export { AppText, Card, Stack, Skeleton, TabPanel, PageLayout, StatusIndicator, StateCard, TrialOff, useTheme, useWorkoutContext, useTrialGate } from './trials-group-d-stubs.ts';
import { control as base, reset as resetBase } from './trials-group-d-stubs.ts';

type Props = Record<string, any>;
type Read = { data: unknown; loading?: boolean; error?: string | null; saved?: boolean };
export const control = {
  reads: {} as Record<string, Read>,
  /** A scoreboard read, by challenge id. */
  boards: {} as Record<string, Read>,
  asked: [] as { path: string; query?: Record<string, string>; gate: string }[],
  refreshed: 0,
  stored: { loaded: true, failed: false, value: { at: null as string | null, seen: null as string[] | null } },
  changes: [] as unknown[],
  opened: [] as string[],
  linksOffered: true,
  shared: [] as string[],
};
export const reset = () => {
  resetBase();
  control.reads = {};
  control.boards = {};
  control.asked = [];
  control.refreshed = 0;
  control.stored = { loaded: true, failed: false, value: { at: null, seen: null } };
  control.changes = [];
  control.opened = [];
  control.linksOffered = true;
  control.shared = [];
  base.userId = 'acct-a';
};

export const AppButton = ({ title, onPress, disabled, accessibilityLabel }: Props) =>
  h('button', { disabled, 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, title);
export const InlineRetry = ({ message, onRetry, what }: Props) =>
  h('div', { role: 'alert' }, h('p', null, message), h('button', { 'aria-label': what ? `Retry ${what}` : undefined, onClick: () => onRetry() }, 'Retry'));
export const StoredFailedCard = ({ onRetry }: Props): ReactNode => h('section', { 'data-ui': 'StoredFailed' }, h('button', { onClick: () => onRetry() }, 'Retry'));
export const ProgressBar = ({ value }: Props) => h('div', { 'data-ui': 'ProgressBar', 'data-value': String(value) });

export const useAccountContext = () => ({ dataReader: { userId: base.userId } });
export const useTrialResource = (spec: { path: string; query?: Record<string, string> }, gate: string) => {
  control.asked.push({ path: spec.path, query: spec.query, gate });
  const id = spec.query?.id;
  const read = id ? control.boards[id] : control.reads[spec.path];
  return {
    data: read?.data ?? null,
    loading: read?.loading ?? !read,
    saved: read?.saved ?? false,
    error: read?.error ?? null,
    refreshing: false,
    refresh: () => {
      control.refreshed += 1;
    },
  };
};
export const useTrialStored = () => ({
  loaded: control.stored.loaded,
  failed: control.stored.failed,
  retry: () => {},
  startAgain: undefined,
  refused: false,
  value: control.stored.value,
  saveFailed: false,
  change: (value: unknown) => control.changes.push(value),
});
export const useTrialLinks = () =>
  control.linksOffered
    ? { friends: () => control.opened.push('friends'), reactions: () => control.opened.push('reactions'), challenges: () => control.opened.push('challenges') }
    : null;
export const SaveFailedNote = () => null;

export const useTrialGateWithRetry = () => ({ gate: base.gate, retry: () => void (base.switchRetries += 1) });
/** Friends’ week draws these two itself; its own tests render them for real. */
export const SinceSection = () => null;
export const MilestonesSection = () => null;
export const Avatar = () => null;
export const TouchSurface = ({ children, onPress, accessibilityLabel }: Props) => h('button', { 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, children);
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
