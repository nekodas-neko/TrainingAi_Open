// Stand-ins for AccountSwitchSheet's neighbours (#4721).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const Sheet = ({ title, onClose, children }: P) =>
  h('div', { role: 'dialog' }, h('h2', null, title as string), h('button', { onClick: onClose as () => void }, 'Close'), children);
export { ConfirmationCard } from './scale-card-stubs-4565.ts';
export const answers: boolean[] = [];
export const account = {
  state: { unsentSwitch: null as { count: number; phoneOnly: string[] } | null },
  answerAccountSwitch: (proceed: boolean) => void answers.push(proceed),
};
export const useAccountContext = () => account;
