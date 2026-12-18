// Crew totals: the resource stubs, with a read that can answer "not found", remembers whether it was asked to drop on leaving,
// the shared Retry, and a weight unit per lift.
import { createElement as h } from 'react';
import { keyOf, reads, refreshed, userId } from './trials-resource-stubs.ts';
export * from './trials-resource-stubs.ts';
type Props = Record<string, any>;
export const options = new Map<string, { dropOnLeave?: boolean }>();
export const InlineRetry = ({ message, onRetry, what }: Props) =>
  h('div', { role: 'alert' }, h('p', null, message), h('button', { 'aria-label': `Retry ${what}`, onClick: () => onRetry() }, 'Retry'));
export const useWeightUnitsByName = () => (name: string) => (name === 'Pound lift' ? 'lb' : 'kg');
export function useTrialResource(spec: { path: string; query?: Record<string, string> }, _gate?: unknown, opts?: { dropOnLeave?: boolean }) {
  const key = keyOf(spec);
  options.set(key, opts ?? {});
  const read = (reads.get(key) ?? {}) as { data?: unknown; error?: string | null; loading?: boolean; notFound?: boolean };
  return {
    data: read.data ?? null,
    error: read.error ?? null,
    loading: read.loading ?? false,
    notFound: read.notFound ?? false,
    refreshing: false,
    refresh: () => void refreshed.push(key),
    resources: { connection: { userId: userId.current } },
  };
}
