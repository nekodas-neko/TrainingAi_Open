import { createElement, Fragment } from 'react';

// Stand-ins for the picker's leaf UI and its network search, so the real picker mounts under
// react-dom with the real nutrition provider and store (#4791). One render of the picker is one
// render of its status line.
export const counts = { renders: 0 };
export const StatusIndicator = () => {
  counts.renders++;
  return null;
};
export const Sheet = ({ actions, children }: { actions?: unknown; children?: unknown }) =>
  createElement(Fragment, null, actions as never, children as never);
export const AppButton = () => null;
export const ListRow = () => null;
export const TextField = () => null;
export const NutritionFieldsForm = () => null;
export const macroKeys: string[] = [];
export const useFoodSearch = () => ({ busy: false, error: null, saved: null, database: null });
export const randomUUID = () => 'id';
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
