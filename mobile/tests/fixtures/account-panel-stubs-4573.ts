// Stand-ins for AccountPanel's neighbours (#4573): the shared UI, the account and the two sheets.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const AppText = ({ children }: P) => h('p', null, children);
export const Card = ({ children }: P) => h('section', null, children);
export const AppButton = ({ title, onPress }: P) => h('button', { onClick: onPress as () => void }, title as string);
export const LoadingIndicator = () => h('progress');
export const AppleSignInButton = () => h('button', null, 'Apple');
export const SignOutSheet = () => null;
export const ChangePasswordSheet = () => h('div', { role: 'dialog' }, 'password sheet');
export const deviceHealthName = 'Health';
export const account = {
  reason: null,
  appleAvailable: false,
  dataReader: { patch: async () => ({}) },
  state: {
    status: 'signedIn',
    profile: null as Record<string, unknown> | null,
    hasSession: true,
    expiresAt: null,
    message: null,
    attemptStale: false,
  },
};
export const useAccountContext = () => account;
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
