import type { ReactNode } from 'react';
import type { CountedRow } from '../data/shared-reads';
import type { useTrialResource } from '../data/useTrialResource';

/** The counted-days read the screen makes once for the two tabs that need it. */
export type CountedRead = ReturnType<typeof useTrialResource<CountedRow[]>>;

/**
 * What each tab of Meals and timing hands the screen: its header words and state, and its content. The screen draws
 * one page and one tab switch around whichever is open, so a tap keeps focus, scroll position and what was typed.
 */
export type MealsTab = {
  subtitle: string;
  busy: boolean;
  error: string | null;
  refreshing: boolean;
  refresh: () => void;
  body: () => ReactNode;
};
