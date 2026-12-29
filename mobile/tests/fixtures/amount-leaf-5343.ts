// The leaf controls the real NumericStepper draws, as plain DOM (#5343). Made for react-dom.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, any> & { children?: ReactNode };
export const Stack = ({ children }: P) => h('div', null, children);
export const AppText = ({ children }: P) => h('p', null, children);
export const TextField = ({ label, value, error, onChangeText, onBlur }: P) =>
  h('div', null,
    h('input', {
      'aria-label': label,
      value,
      onBlur,
      onChange: (e: { target: { value: string } }) => onChangeText(e.target.value),
    }),
    error ? h('p', { 'data-error': label }, error) : null);
export const AppButton = ({ title, accessibilityLabel, disabled, onPress }: P) =>
  h('button', { disabled, 'aria-label': accessibilityLabel, onClick: onPress }, title);
export const IconButton = ({ label, disabled, onPress }: P) =>
  h('button', { disabled, 'aria-label': label, onClick: onPress });
export const useTheme = () => ({ theme: { sizes: {}, spacing: {} } });
export const feedback = () => {};
