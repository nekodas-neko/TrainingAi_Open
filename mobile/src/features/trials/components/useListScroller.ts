import { useMemo, type RefObject } from 'react';
import type { FlatList } from 'react-native';
import { useRevealFocusedBox } from '../../../shared/ui/useRevealFocusedBox';
import { useScrollToTop } from '../../../shared/ui/ScrollToTop';
import { scrollerOf } from './list-scroller';

/**
 * A page drawn as a `FlatList` keeps what a `TabPanel` gave it: a focused note is scrolled above the
 * keyboard, and tapping the open tab scrolls back to the top (#4768).
 */
export function useListScroller(list: RefObject<FlatList<never> | null>) {
  const scroller = useMemo(() => scrollerOf(list), [list]);
  useRevealFocusedBox(scroller);
  useScrollToTop(scroller);
}
