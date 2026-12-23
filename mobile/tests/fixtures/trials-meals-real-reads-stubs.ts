// Stand-ins for Meals and timing run over the real resource layer: the UI kit, the providers and a gate a test sets.
export * from './tonight-lifts-real-hook-stubs.ts';
import { createElement as h } from 'react';

export const SegmentedControl = ({ options, onChange }: { options: { label: string; value: string }[]; onChange: (value: string) => void }) =>
  h('div', null, options.map((o) => h('button', { key: o.value, onClick: () => onChange(o.value) }, o.label)));
export const TextField = () => null;
export const useNutritionSelector = () => null;
export const useProteinReads = () => ({ mealTypes: null, days: [{ date: '2026-12-17', logs: null }], readingDays: [], readingMeals: false, refresh: () => {}, loading: false });
export const useProteinThreshold = () => ({ grams: null, loaded: true, failed: false, saveFailed: false, set: () => {}, retry: () => {}, startAgain: null });
export const SpokenRow = () => null;
export const SaveFailedNote = () => null;
export const StartAgain = () => null;
export const EatingWindowStrip = () => null;
export const GroupCard = () => null;
export const BarChart = () => null;
export const useTrialGateWithRetry = () => ({ gate: 'on' as const, retry: () => {} });
