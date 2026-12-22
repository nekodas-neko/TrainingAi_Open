import { createElement, forwardRef, useImperativeHandle, type Ref } from 'react';

// A ScrollView that records the props it was given and the scrolls it was asked for.
export const seen: { props: Record<string, any>; scrolls: number[]; real: number | null } = {
  props: {},
  scrolls: [],
  real: null,
};
export const ScrollView = forwardRef(function ScrollView(props: any, ref: Ref<unknown>) {
  seen.props = props;
  useImperativeHandle(ref, () => ({
    scrollTo: ({ y }: { y: number }) => seen.scrolls.push(y),
    // The content's window position: the scroll view's top (0) minus where the list really is.
    ...(seen.real === null
      ? {}
      : {
          getInnerViewRef: () => ({
            measureInWindow: (cb: (x: number, y: number) => void) => cb(0, -seen.real!),
          }),
        }),
    getNativeScrollRef: () => ({
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) =>
        cb(0, 0, 300, 600),
    }),
  }));
  return createElement('div', null, props.children);
});
