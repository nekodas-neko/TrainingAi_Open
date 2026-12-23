// Stand-ins for the signed-out card's neighbours (#4363): the shared UI and the account.
export * from './account-panel-stubs-4573.ts';
import { account } from './account-panel-stubs-4573.ts';
import { createElement as h } from 'react';

export const calls: string[] = [];
Object.assign(account, {
  signIn: () => void calls.push('signIn'),
  signInWithApple: () => void calls.push('apple'),
  cancel: () => void calls.push('cancel'),
  signOut: () => void calls.push('signOut'),
});
export const StateCard = ({ title }: { title: string }) => h('section', null, title);
export const Badge = () => null;
export const Notice = () => null;
export const StatusIndicator = () => null;
export const useOpenAccount = () => null;
