import { createElement, Fragment } from 'react';

// Stand-ins for the UI kit, health and workout providers around the real End of Day sheet (#5044).
// The draft hook, nutrition provider and store are the real ones; the draft lives in `drafts`.
export const drafts = new Map<string, unknown>();
type Props = { children?: unknown; [key: string]: any };
const wrap = ({ children }: Props) => createElement(Fragment, null, children as never);
const none = () => null;
export const AppText = none, Card = none, MarkdownText = none, MultiChoice = none,
  StatusIndicator = none, TextField = none, HealthViewReady = none, DayReadThrough = none,
  DayReviewTrends = none, MealBackfill = none, FoodLogger = none, DayTotals = none;
export const Stack = wrap;
export const Sheet = ({ children, footer }: Props) => createElement(Fragment, null, children as never, footer);
export const SheetFooter = wrap;
export const AppButton = ({ title, onPress, disabled }: Props) =>
  createElement('button', { onClick: onPress, disabled }, title);
export const ChoiceScale = ({ label, value, options, onChange }: Props) =>
  createElement('div', null, options.map((option: { value: number }) =>
    createElement('button', {
      key: option.value,
      'aria-pressed': option.value === value,
      onClick: () => onChange(option.value),
    }, `${label} ${option.value}`)));
export const useTheme = () => ({ theme: { sizes: { chartHeight: 1 } } });
export const useHealthData = () => ({ connected: false });
export const batterySpec = () => ({}), energySpec = batterySpec, foodTimelineSpec = batterySpec,
  healthDaySpec = batterySpec, stressSpec = batterySpec, hrProfileSpec = {};
const resources = {
  connection: { origin: 'https://example.com', userId: 'one' },
  draft: async (key: string, schema: { parse: (v: unknown) => unknown }) =>
    drafts.has(key) ? schema.parse(drafts.get(key)) : null,
  saveDraft: async (key: string, value: unknown) => void drafts.set(key, value),
  clearDraft: async (key: string) => void drafts.delete(key),
  draftClearCount: () => 0,
};
export const useWorkoutResources = () => resources;
export const useWorkoutResource = () => ({ data: null, loading: false, error: null });
export const failureNotice = (message: string) => message;
export const aiFailureText = failureNotice;
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
