// #4612: Cheers with its confirm card and buttons drawn, over reads a test can mark as being asked again.
import { createElement as h } from 'react';
export * from './trials-cards-stubs.ts';
import { useTrialResource as read } from './trials-cards-stubs.ts';

/** The paths whose read is in flight again. */
export const again = new Set<string>();
export function useTrialResource(spec: { path: string }, gate?: string) {
  return { ...read(spec, gate), refreshing: again.has(spec.path) };
}
export const AppButton = ({ title, onPress, disabled }: { title: string; onPress?: () => void; disabled?: boolean }) =>
  h('button', { disabled, onClick: () => onPress?.() }, title);
export const ConfirmationCard = ({ confirmLabel, onConfirm }: { confirmLabel: string; onConfirm: () => void }) =>
  h('button', { onClick: () => onConfirm() }, confirmLabel);
export const useTheme = () => ({ theme: { spacing: { md: 12, lg: 16 }, sizes: { weekVolumeChart: 100, touchTarget: 48 }, colors: { border: '#000' }, friends: { purple: '#80f' } } });
import { sent } from './trials-cards-stubs.ts';
const account = {
  write: async (...write: unknown[]) => {
    if (sent.hold) await sent.hold;
    sent.writes.push(write);
  },
  load: async () => undefined,
  invalidate: () => {},
};
export const useWorkoutResources = () => account;
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
