// #4840: the stand-ins the three group-A Trials render with. The UI kit, theme and reads are the ones the other rendered
// Trial tests use (`trials-resource-stubs.ts`); this adds a gate a test can set, the shared failed-read button, and a log
// of every read the screen asked for while the Trial was on (so a Trial that is off is seen to ask for nothing).
import { createElement as h } from 'react';
import { keyOf, reads, refreshed, userId } from './trials-resource-stubs.ts';

export * from './trials-resource-stubs.ts';
export const gate = { current: 'on' as 'on' | 'off' | 'loading' };
export const asked: string[] = [];
export const useTrialGate = () => gate.current;
export function useTrialResource(spec: { path: string; query?: Record<string, string> }, given: string) {
  const key = keyOf(spec);
  if (given === 'on') asked.push(key);
  const read = given === 'on' ? (reads.get(key) ?? {}) : {};
  return {
    data: read.data ?? null,
    error: read.error ?? null,
    loading: read.loading ?? false,
    notFound: false,
    refreshing: false,
    refresh: () => void refreshed.push(key),
    resources: { connection: { userId: userId.current } },
  };
}
export const InlineRetry = ({ message, onRetry, label = 'Retry', what }: { message: string; onRetry: () => void; label?: string; what?: string }) =>
  h('div', { role: 'alert' }, h('p', null, message), h('button', { 'aria-label': what ? `Retry ${what}` : undefined, onClick: () => onRetry() }, label));
export const SpokenRow = ({ label, text }: { label: string; text: string }) => h('div', { 'aria-label': `${label}: ${text}` }, h('p', null, label), h('p', null, text));
// The programs list's read, by path: the real module reaches the native device.
export const programSpec = { path: '/api/workout-templates' };
// The friends list and meal-sharing reads, by path: the real modules reach the native device.
export const friendsSpec = { path: '/api/friends' };
export const mealSharingSpec = { path: '/api/user/preferences' };
export const isSharing = (data: { shareMealLibrary?: unknown } | null | undefined) => data?.shareMealLibrary === true;
// An always-on read (#4612), for a screen that is not a Trial: the same reads and log, with no gate.
export const useWorkoutResource = (spec: { path: string; query?: Record<string, string> }) => useTrialResource(spec, 'on');
