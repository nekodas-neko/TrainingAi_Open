// #4964: stand-ins for what the pace planner screen imports, so its delayed distance save runs under react-dom.
import { createElement as h } from 'react';

export * from './trials-resource-stubs.ts';
export const changes: unknown[] = [];
const change = (next: unknown) => void changes.push(next);
const value = { distanceKm: null };
export const useTrialStored = () => ({ loaded: true, failed: false, value, change, retry() {}, saveFailed: false });
export const TextField = ({ label, value: text, onChangeText }: { label: string; value: string; onChangeText: (t: string) => void }) =>
  h('input', { 'aria-label': label, value: text, onChange: (e: { target: { value: string } }) => onChangeText(e.target.value) });
export const NumericStepper = () => null;
export const SegmentedControl = () => null;
export const InlineRetry = () => null;
export const SaveFailedNote = () => null;
export const StoredFailedCard = () => null;
export const raceRunsSpec = { path: '/api/activity-logs' };
