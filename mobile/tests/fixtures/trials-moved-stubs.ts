// The parts of the UI kit the moved-notes row draws, with its disclosure already open.
import { createElement as h } from 'react';

type Props = Record<string, any>;
export const AppText = ({ children }: Props) => h('p', null, children);
export const Stack = ({ children }: Props) => h('div', null, children);
export const Disclosure = ({ title, children }: Props) => h('section', null, h('button', null, title), children);
