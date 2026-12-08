import { createElement, forwardRef, useImperativeHandle, type Ref } from 'react';
// @ts-ignore: react-native-web ships no types here
import * as rnw from 'react-native-web';

// @ts-ignore
export * from 'react-native-web';
export const seen: { props: Record<string, any> } = { props: {} };
const Recorder = forwardRef(function Recorder(props: any, ref: Ref<unknown>) {
  seen.props = props;
  useImperativeHandle(ref, () => ({ scrollTo: () => {} }));
  return createElement('div', null, props.children);
});
export const Animated = { ...rnw.Animated, ScrollView: Recorder };
export const feedback = () => {};
export const useTheme = () => ({ theme: { spacing: { lg: 16 } } });
export const PageDots = () => null;
export const useReducedMotion = () => true;
