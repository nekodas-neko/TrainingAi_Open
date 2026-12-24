// The session screen's UI stand-ins (`plan-render-stubs.ts`) with a button that can be pressed and a
// Start card that keeps what it was given, so the REAL SessionScreen, useSessionPreparation and
// useBreakChoice run under jsdom (#5090).
import { createElement as h } from 'react';
export * from './plan-render-stubs.ts';
export { useHealthClock, useHome, useJournalSelector } from './after-break-stubs-5090.ts';

export const given: { label?: string; options?: any; disabled?: boolean; sheetDisabled?: boolean } = {};
export const AppButton = ({ title, onPress }: { title: string; onPress?: () => void }) =>
  h('button', { onClick: onPress }, title);
export const StartWorkoutCard = (props: {
  actionLabel?: string; options: unknown; disabled?: boolean; launchExerciseId?: string;
}) => {
  // The exercise sheet's Start names a lift; the footer's does not.
  if (props.launchExerciseId) given.sheetDisabled = props.disabled;
  else Object.assign(given, { label: props.actionLabel, options: props.options, disabled: props.disabled });
  return h('div', null, props.actionLabel);
};
export const Sheet = ({ visible, children }: { visible: boolean; children?: unknown }) =>
  visible ? h('div', null, children as never) : null;
export const PrescriptionControls = ({ onSelect }: { onSelect: (id: string) => void }) =>
  h('button', { onClick: () => onSelect('10000000-0000-4000-8000-000000000003') }, 'Open the lift');
