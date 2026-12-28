// Stand-ins for the assistant card's neighbours (#5019): the shared UI, the theme and the clipboard.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, any> & { children?: ReactNode };
const spoken = (label?: string): Record<string, string> => (label ? { 'aria-label': label } : {});
export const AppText = ({ children, accessibilityLabel }: P) => h('p', spoken(accessibilityLabel), children);
export const Card = ({ children }: P) => h('section', null, children);
export const Stack = ({ children }: P) => h('div', null, children);
export const Icon = ({ name }: P) => h('i', { 'data-icon': name });
export const Notice = ({ title, message }: P) => h('div', { role: 'alert' }, `${title}: ${message}`);
export const AppButton = ({ title, onPress, disabled, busy, accessibilityLabel }: P) =>
  h('button', { onClick: onPress, disabled: disabled || busy, ...spoken(accessibilityLabel) }, title);
export const SegmentedControl = ({ label, options, value, onChange }: P) =>
  h('div', { role: 'radiogroup', 'aria-label': label }, options.map((o: { label: string; value: string }) =>
    h('div', { key: o.value, role: 'radio', 'aria-checked': String(o.value === value), onClick: () => onChange(o.value) }, o.label)));
export const ListRow = ({ title, subtitle, checked, onPress, disabled }: P) =>
  h('div', { role: 'checkbox', 'aria-checked': String(checked), 'data-row': title, onClick: disabled ? undefined : onPress }, title, subtitle);
export const TextField = ({ label, value, onChangeText, maxLength }: P) =>
  h('input', { 'aria-label': label, value, 'data-max': maxLength, 'data-name': 'name', onChange: () => {}, ref: (node: unknown) => {
      if (node) field.type = onChangeText;
    } });
export const field = { type: (_: string) => {} };
export const ConfirmationCard = ({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel }: P) =>
  h('div', { role: 'alertdialog' }, title, message, h('button', { onClick: onConfirm }, confirmLabel), h('button', { onClick: onCancel }, cancelLabel));
/** The sheet's ways out: `close` stands for the close button, the backdrop and a swipe. */
export const sheet = { close: () => {}, back: undefined as undefined | (() => void) };
export const Sheet = ({ title, onClose, onBack, children, footer }: P) => {
  sheet.close = onClose;
  sheet.back = onBack;
  return h('div', { role: 'dialog', 'aria-label': title }, h('h2', null, title), children, footer);
};
export const useTheme = () => ({
  theme: { sizes: { iconSmall: 16 }, colors: { raised: '#123' }, radii: { control: 12 }, spacing: { xs: 4, md: 12 } },
});
export const clipboard = { copied: [] as string[], fails: false };
export async function setStringAsync(text: string) {
  if (clipboard.fails) throw new Error(`refused ${text}`);
  clipboard.copied.push(text);
  return true;
}
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
