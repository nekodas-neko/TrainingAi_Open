// Plain-HTML stand-ins for the native boxes and the Ready card's own sub-components, so the real
// ExerciseReady and ExerciseDetails render with react-dom/server and a test reads what they print.
import { createElement as h, type ReactNode } from 'react';

export * from './unit-and-rm-stubs.ts';
type Props = { children?: ReactNode };
export const ScrollView = ({ children }: Props) => h('div', null, children);
export const ExerciseHeading = () => null;
export const ReadyProgress = () => null;
export const InjuryControls = () => null;
export const PreviousSession = () => null;
