// The session screen's UI stand-ins (`plan-render-stubs.ts`) with a button that can be pressed and a
// Start card that keeps what it was given, so the REAL SessionScreen, useSessionPreparation and
// useBreakChoice run under jsdom (#5090).
import { createElement as h } from 'react';
export * from './plan-render-stubs.ts';
export { useHealthClock, useHome, useJournalSelector } from './after-break-stubs-5090.ts';

export const given: { label?: string; options?: any; disabled?: boolean } = {};
export const AppButton = ({ title, onPress }: { title: string; onPress?: () => void }) =>
  h('button', { onClick: onPress }, title);
export const StartWorkoutCard = (props: { actionLabel?: string; options: unknown; disabled?: boolean }) => {
  Object.assign(given, { label: props.actionLabel, options: props.options, disabled: props.disabled });
  return h('div', null, props.actionLabel);
};
