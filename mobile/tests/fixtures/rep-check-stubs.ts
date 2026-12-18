// Plain-DOM stand-ins for the UI kit and Trial providers, so the Rep check Trial renders under react-dom (#4893).
// It builds on the trainer Trials' stubs and adds the few pieces this screen uses that those do not.
import { createElement as h } from 'react';

type Props = Record<string, any>;
export * from './trials-trainer-stubs.ts';

export const ProgressBar = ({ value }: Props) => h('div', { role: 'progressbar', 'aria-valuenow': Math.round((value ?? 0) * 100) });
export const Icon = ({ name }: Props) => h('i', { 'data-icon': name });
export const Picker = ({ label, value, options, onChange }: Props) =>
  h(
    'select',
    { 'aria-label': label, value, onChange: (e: any) => onChange(e.target.value) },
    (options as { value: string; label: string }[]).map((o) => h('option', { key: o.value, value: o.value }, o.label)),
  );
