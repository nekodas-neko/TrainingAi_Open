import { Platform, type KeyboardTypeOptions } from 'react-native';

/**
 * The keyboard for a number box. `numbers-and-punctuation` is an iOS-only type: Android quietly
 * opens the ordinary letter keyboard for it, so a box that never takes a minus must not use it.
 *   whole   – digits only (`number-pad`)
 *   signed  – the range reaches below zero, so the keyboard must offer a minus on both platforms:
 *             iOS `numbers-and-punctuation`, Android `numeric` (React Native sets its signed and
 *             decimal flags there; `decimal-pad` has no minus key)
 *   neither – digits and a point (`decimal-pad`)
 */
export function numericKeyboard({
  signed = false,
  whole = false,
}: {
  signed?: boolean;
  whole?: boolean;
}): KeyboardTypeOptions {
  if (signed) return Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric';
  return whole ? 'number-pad' : 'decimal-pad';
}
