// #4925: plain-DOM stand-ins so the real hub screen, its rows and the real Trial card render under react-dom,
// with the real hooks reading a real local store.
import { createElement as h, Fragment, type ReactNode } from 'react';

type Props = Record<string, any>;

export const world: { storage: unknown; connection: unknown; type: (text: string) => void } = {
  storage: null,
  connection: null,
  type: () => {},
};

export const useLocalStorage = () => world.storage;
export const useAccountContext = () => ({ dataReader: world.connection });
// One object, as the real provider gives: a new one each draw would re-draw every row and hide a broken memo.
const resources = {};
export const useWorkoutResources = () => resources;
/** The label of each switch drawn, one entry per draw. */
export const drawn: string[] = [];
export const forgetTrialViews = async () => {};
export const useListScroller = () => {};
export const StartAgain = () => null;

const element = (value: unknown): ReactNode => (typeof value === 'function' ? h(value as () => ReactNode) : (value as ReactNode));
/** Every row is drawn: jsdom has no layout for a real list to window against. */
export const FlatList = ({ data, renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent, ListEmptyComponent }: Props) =>
  h('div', null, element(ListHeaderComponent),
    data.length ? data.map((item: unknown, index: number) => h(Fragment, { key: keyExtractor(item) }, renderItem({ item, index }))) : element(ListEmptyComponent),
    element(ListFooterComponent));
export const View = ({ children, style }: Props) => h('div', { 'data-fill': style?.backgroundColor }, children);
/** The labels TalkBack was moved to, in order. */
export const focused: (string | null)[] = [];
export const AccessibilityInfo = {
  announceForAccessibility: () => {},
  sendAccessibilityEvent: (node: { getAttribute(name: string): string | null }) => void focused.push(node.getAttribute('aria-label')),
};
export const AppState = { addEventListener: () => ({ remove: () => {} }) };

export const AppText = ({ children }: Props) => h('p', null, children);
export const Card = ({ children }: Props) => h('section', { 'data-ui': 'Card' }, children);
export const Stack = ({ children }: Props) => h('div', null, children);
export const Skeleton = () => h('div', { 'data-ui': 'Skeleton' });
export const Badge = ({ label }: Props) => h('b', null, label);
export const DisclosureIcon = () => null;
// Drawn already open: what it holds is what the test reads.
export const Disclosure = ({ title, children }: Props) => h('section', null, h('button', null, title), children);
export const PageLayout = ({ children, subtitle }: Props) => h('main', null, h('h1', null, subtitle), children);
export const StateCard = ({ title, action, onAction }: Props) =>
  h('section', null, h('p', null, title), action ? h('button', { onClick: () => onAction?.() }, action) : null);
export const AppButton = ({ title, accessibilityLabel, accessibilityState, onPress }: Props) =>
  h('button', { 'aria-label': accessibilityLabel ?? title, 'aria-expanded': accessibilityState?.expanded, onClick: () => onPress?.() }, title);
export const Pressable = ({ children, accessibilityLabel, onPress }: Props) =>
  h('button', { 'data-ui': 'RowArea', 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, children);
export const ListRow = ({ title, subtitle, trailing, accessibilityLabel, expanded, onPress }: Props) =>
  h(onPress ? 'button' : 'div', { 'data-ui': 'GroupRow', 'aria-label': accessibilityLabel, 'aria-expanded': expanded, onClick: onPress }, h('span', null, title), h('span', null, subtitle), trailing as ReactNode);
export const SwitchRow = ({ label, value, onValueChange }: Props) => {
  drawn.push(label);
  return h('button', { role: 'switch', 'aria-label': label, 'aria-checked': value, onClick: () => onValueChange(!value) });
};
export const ChipPicker = ({ options, value, onChange }: Props) =>
  h('div', null, options.map((option: Props) =>
    h('button', { key: option.value, 'aria-label': option.accessibilityLabel ?? option.label, 'aria-pressed': value === option.value, onClick: () => onChange(value === option.value ? null : option.value) }, option.label)));
export const TextField = ({ label, value, onChangeText }: Props) => {
  if (label === 'Search Trials') world.type = onChangeText;
  return h('input', { 'aria-label': label, value, readOnly: true });
};

export const useTheme = () => ({
  theme: {
    spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
    radii: { card: 16 },
    sizes: { touchTarget: 48, button: 48, weekVolumeChart: 100 },
    colors: { border: '#000', surface: '#111', brandText: '#0f0', brandSurface: '#030' },
  },
});
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
