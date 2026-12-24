// Stand-ins for the card shown with no heart-rate source.
import { createElement as h, type ReactNode } from 'react';

type P = { children?: ReactNode };
export const deviceHealthName = 'Health Connect';
export const Card = ({ children }: P) => h('section', null, children);
export const AppText = ({ children }: P) => h('p', null, children);
export const AppButton = () => null;
export const world = { load: null as unknown };
export const loadSpec = {};
export const useWorkoutResource = () => ({ data: world.load });
