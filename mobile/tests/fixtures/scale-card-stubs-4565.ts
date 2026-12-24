// Stand-ins for ScaleCard's neighbours (#4565): the shared UI, the scale session and the reads.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const fake = {
  scale: {
    state: {
      ready: true, available: true, scanning: false, found: [], scanError: null, scanned: false,
      permission: 'granted', radio: 'on', phase: 'connected', queued: 0, result: null,
      paired: { id: 'scale-1', name: 'Test scale' } as { id: string; name: string } | null,
    } as Record<string, unknown>,
    forgets: 0,
  },
  waiting: { data: null, error: null, refreshes: 0 } as { data: unknown; error: string | null; refreshes: number },
  today: { data: null, error: null, refreshes: 0 } as { data: unknown; error: string | null; refreshes: number },
};
export const Stack = ({ children }: P) => h('div', null, children);
export const AppText = ({ children }: P) => h('span', null, children);
export const Card = ({ children }: P) => h('section', null, children);
export const Icon = () => null;
export const Badge = ({ label }: P) => h('i', null, label as string);
export const ListRow = ({ title }: P) => h('div', null, title as string);
export const Notice = ({ title, message, error }: P) =>
  h('p', { role: error ? 'alert' : undefined }, `${title} / ${message}`);
export const AppButton = ({ title, onPress, disabled }: P) =>
  h('button', { onClick: onPress as () => void, disabled: !!disabled }, title as string);
export const LoadingIndicator = () => h('progress');
export const ConfirmationCard = ({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel }: P) =>
  h(
    'div',
    { role: 'dialog' },
    h('h3', null, title as string),
    h('p', null, message as string),
    h('button', { onClick: onCancel as () => void }, cancelLabel as string),
    h('button', { onClick: onConfirm as () => void }, confirmLabel as string),
  );
export const BodyStatus = ({ label, error, onRetry }: P) =>
  error
    ? h('div', null, h('p', { role: 'alert' }, `${label} unavailable / ${error}`), h('button', { onClick: onRetry as () => void }, 'Retry'))
    : null;
export const useWorkoutContext = () => ({ timezone: 'Australia/Brisbane' });
const resource = (r: typeof fake.waiting) => ({
  ...r, loading: false, refreshing: false, saved: false, connected: true, resources: null,
  refresh: () => void (r.refreshes += 1),
});
export const useWorkoutResource = (spec: { path: string }) =>
  resource(spec.path.endsWith('pending') ? fake.waiting : fake.today);
export const failureNotice = (notice: string) => notice;
export const useScale = () => ({
  state: fake.scale.state,
  session: { endScan: () => {}, forget: () => void (fake.scale.forgets += 1), retry: () => {}, scan: () => {}, pair: () => {}, allowAccess: () => {} },
});
export const useScaleHold = () => {};

export const strap = {
  forgets: 0,
  state: {
    ready: true, available: true, scanning: false, found: [], scanError: null, scanned: false,
    permission: 'granted', radio: 'on', link: 'connected', bpm: null, worn: true,
    paired: { id: 'strap-1', name: 'Test strap', battery: null },
  } as Record<string, unknown>,
};
export const useStrap = () => ({
  state: strap.state,
  session: { endScan: () => {}, forget: () => void (strap.forgets += 1), retry: () => {}, scan: () => {}, pair: () => {}, allowAccess: () => {} },
});
export const useStrapHold = () => {};
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
