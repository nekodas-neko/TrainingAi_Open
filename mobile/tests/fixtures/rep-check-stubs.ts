// Plain-DOM stand-ins for the UI kit and Trial providers, so the Rep check Trial renders under react-dom (#4893).
// It builds on the trainer Trials' stubs and adds the few pieces this screen uses that those do not.
import { createElement as h } from 'react';

type Props = Record<string, any>;
export * from './trials-trainer-stubs.ts';

export const PageLayout = ({ children, title, subtitle, footer }: Props) =>
  h('main', { 'data-title': title }, h('h1', null, title), h('p', { 'data-subtitle': 'true' }, subtitle), children, footer ? h('footer', null, footer) : null);
export const ProgressBar = ({ value }: Props) => h('div', { role: 'progressbar', 'aria-valuenow': Math.round((value ?? 0) * 100) });
export const Icon = ({ name }: Props) => h('i', { 'data-icon': name });
export const Picker = ({ label, value, options, onChange }: Props) =>
  h(
    'select',
    { 'aria-label': label, value, onChange: (e: any) => onChange(e.target.value) },
    (options as { value: string; label: string; subtitle?: string }[]).map((o) =>
      h('option', { key: o.value, value: o.value }, o.subtitle ? `${o.label} (${o.subtitle})` : o.label),
    ),
  );

/** What the picker does next: a test sets it per call. Each call is counted. */
export const picker = {
  next: (): Promise<{ uri: string; durationMs: number | null; discard: () => void } | null> => Promise.resolve(null),
  calls: 0,
};
export const pickClip = () => {
  picker.calls += 1;
  return picker.next();
};
/** A picked clip whose discards are counted in `discarded`. */
export const discarded: string[] = [];
export const pickedClip = (uri: string, durationMs: number | null) => ({ uri, durationMs, discard: () => void discarded.push(uri) });
