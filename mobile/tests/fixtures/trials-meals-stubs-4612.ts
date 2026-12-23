// The Meals tab's stand-ins: the shared components and held reads of trials-cards-stubs, plus the phone's food logs.
export * from './trials-cards-stubs.ts';
import { createElement as h } from 'react';

export const TextField = ({ value, onChangeText }: { value: string; onChangeText: (text: string) => void }) =>
  h('input', { value, onChange: (event: { target: { value: string } }) => onChangeText(event.target.value) });

export const phone = { mealTypes: null as null | { id: string; name: string; sortOrder: number }[], days: [] as { date: string; logs: { mealTypeId: string; proteinG: number }[] | null }[], readingDays: [] as string[], grams: null as number | null };
export const useProteinReads = () => ({ mealTypes: phone.mealTypes, days: phone.days, readingDays: phone.readingDays, readingMeals: false, refresh: () => {}, loading: false });
export const useProteinThreshold = () => ({ grams: phone.grams, loaded: true, failed: false, saveFailed: false, set: () => {}, retry: () => {}, startAgain: null });
export const SpokenRow = () => null;
export const SaveFailedNote = () => null;
export const StartAgain = () => null;
export const EatingWindowStrip = () => null;
export const BarChart = ({ bars }: { bars: { label: string }[] }) => h('div', { 'data-kind': 'bars' }, bars.map((bar, i) => h('span', { key: i }, bar.label)));
export const ReadFailedCard = () => null;
