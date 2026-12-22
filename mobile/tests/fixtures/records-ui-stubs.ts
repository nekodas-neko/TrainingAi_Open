// Stand-ins for the shared UI barrel, for the Oura row and Nutrition records card tests (#4362).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const Card = ({ children }: P) => h('section', null, children);
export const Icon = () => null;
export const ListRow = ({ title, subtitle, onPress }: P) =>
  h('button', { onClick: onPress as () => void }, `${title as string} — ${subtitle as string}`);
export const StateCard = ({ title, message, loading, action, onAction }: P) =>
  h(
    'section',
    { 'data-loading': loading ? 'yes' : 'no' },
    h('h2', null, title as string),
    h('p', null, message as string),
    action ? h('button', { onClick: onAction as () => void, disabled: !!loading }, action as string) : null,
  );
