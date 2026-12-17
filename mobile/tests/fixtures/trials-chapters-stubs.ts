// #4879: stand-ins for Body chapters: the trials-screen stubs (real stored-value hooks over a fake phone) with a body read
// the test sets, text fields, and group cards that carry their spoken label.
import { createElement as h } from 'react';
export * from './trials-screen-stubs.ts';
type Props = Record<string, any>;
export const bodyRead: { data: unknown; error: string | null; loading: boolean; refreshed: number } = { data: null, error: null, loading: false, refreshed: 0 };
export const useTrialResource = () => ({ data: bodyRead.data, loading: bodyRead.loading, error: bodyRead.error, refreshing: false, refresh: () => { bodyRead.refreshed += 1; } });
export const TextField = ({ label, value, onChangeText }: Props) =>
  h('input', { 'aria-label': label, value, onChange: (e: { target: { value: string } }) => onChangeText?.(e.target.value) });
export const GroupCard = ({ title, count, lines, label }: Props) =>
  h('section', { 'data-ui': 'GroupCard', 'aria-label': label }, h('p', null, title), h('p', null, count), ...lines.map((line: string) => h('p', { key: line }, line)));
export const SaveFailedNote = () => h('p', { role: 'alert' }, 'Couldn’t save that.');
