import type { RefObject } from 'react';
import type { FlatList, ScrollView } from 'react-native';

/** The scroll view inside a list, as a ref: what the keyboard reveal and tap-the-tab-to-top read. */
export function scrollerOf(list: RefObject<FlatList<never> | null>): RefObject<ScrollView | null> {
  return {
    get current() {
      return (list.current?.getScrollResponder?.() as ScrollView | null | undefined) ?? null;
    },
    set current(_value: ScrollView | null) {},
  };
}
