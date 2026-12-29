// Drives the real amount boxes (#5343): the redirects that put their leaves on plain DOM, and the
// typing, leaving and reading a test does.
import { here } from './dom-harness.ts';

const leaf = here('./amount-leaf-5343.ts');
const ui = (name: string) => here(`../../src/shared/ui/${name}.tsx`);
export const amountRedirects = [
  // The collapsing section runs for real: closing it is what dropped a refused amount.
  {
    from: ui('Disclosure'),
    to: here('./disclosure-leaf-5343.ts'),
    specifiers: ['./useReducedMotion', './layoutMotion', './Stack', 'react-native', './Pressable',
      './DisclosureIcon', './ExpanderRow', './AppText', './IconButton', '../theme/ThemeProvider', './pressFeedback'],
  },
  {
    from: ui('NumericStepper'),
    to: leaf,
    specifiers: ['../../integrations/feedback/haptics', './AppButton', './Stack', './TextField',
      '../theme/ThemeProvider', './IconButton', './AppText'],
  },
];

const doc = () => (globalThis as any).document;
export const input = (label: string) => doc().querySelector(`input[aria-label="${label}"]`);
export const errorUnder = (label: string): string | null =>
  doc().querySelector(`[data-error="${label}"]`)?.textContent ?? null;
export const button = (title: string) =>
  [...doc().querySelectorAll('button')].find((b: any) => b.textContent === title) as any;
export async function typeInto(act: (fn: () => Promise<unknown>) => Promise<void>, label: string, text: string) {
  const win = (globalThis as any).window;
  const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input(label), text);
    input(label).dispatchEvent(new win.Event('input', { bubbles: true }));
  });
}
export async function leave(act: (fn: () => Promise<unknown>) => Promise<void>, label: string) {
  const win = (globalThis as any).window;
  await act(async () => void input(label).dispatchEvent(new win.FocusEvent('focusout', { bubbles: true })));
}
