// #4612: the four friends screens with every part drawn for real, so each Retry can be pressed and followed to its read.
import { createElement as h, useState, type ReactNode } from 'react';
export * from './trials-cards-stubs.ts';

type Props = Record<string, any>;
export const AppButton = ({ title, onPress }: Props) => h('button', { onClick: () => onPress?.() }, title);
export const Disclosure = ({ title, children }: { title: string; children?: ReactNode }) => {
  const [open, setOpen] = useState(false);
  return h('div', null, h('button', { onClick: () => setOpen(!open) }, title), open ? children : null);
};
/** The header's own retry, under another name so a card's Retry stays the only one called that. */
export const StatusIndicator = ({ error, onRetry }: Props) => (error ? h('button', { onClick: () => onRetry() }, 'Header retry') : null);
export const NumericStepper = () => null;
export const PageLayout = ({ children, actions }: Props) => h('main', null, actions, children);
/** What is kept on the phone: a test names the key that cannot be read, and sees which was asked for again. */
export const stored = { failed: null as string | null, retried: [] as string[] };
export const useTrialStored = (key: string, _read?: unknown, _save?: unknown, empty?: () => unknown) => ({
  loaded: stored.failed !== key,
  failed: stored.failed === key,
  saveFailed: false,
  retry: () => void stored.retried.push(key),
  startAgain: undefined,
  value: empty ? empty() : {},
  change: () => {},
});
export const StoredFailedCard = ({ onRetry }: Props) => h('button', { onClick: () => onRetry() }, 'Retry');
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
