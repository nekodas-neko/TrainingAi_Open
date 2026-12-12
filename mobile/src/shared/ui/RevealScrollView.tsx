import { forwardRef } from 'react';
import { ScrollView, type ScrollViewProps } from 'react-native';
import { useRevealFocusedBox } from './useRevealFocusedBox';
import { useRef, useImperativeHandle } from 'react';

/**
 * A plain ScrollView that scrolls a focused box above the keyboard (#4590). Every page and
 * start-up screen that scrolls and is not rearrangeable uses this, so the reveal is not limited to
 * `ReorderScrollView`.
 */
export const RevealScrollView = forwardRef<ScrollView, ScrollViewProps>(
  function RevealScrollView(props, ref) {
    const view = useRef<ScrollView>(null);
    useImperativeHandle(ref, () => view.current as ScrollView);
    useRevealFocusedBox(view);
    return <ScrollView {...props} ref={view} />;
  },
);
