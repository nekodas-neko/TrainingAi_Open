import type { ReactNode } from 'react';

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
