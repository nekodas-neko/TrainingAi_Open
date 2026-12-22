// Stand-in for the shared TextField: draws the value and the error line as text, so a test can read
// what a person would see under the box.
import { createElement as h } from 'react';

type Props = Record<string, unknown>;
export const TextField = ({ label, value, error }: Props) =>
  h('div', { 'data-ui': 'TextField' }, h('label', null, label as string), h('input', { value: value as string, readOnly: true }), error ? h('p', { role: 'alert' }, error as string) : null);
