// Android draws edge to edge, so the window no longer shrinks when the keyboard opens and a box low
// on a page or sheet ends up under it (#4590). Every page and sheet container therefore pads itself
// by the keyboard's height on both platforms, and a scroll view brings the focused box (with the
// message under it) above the keyboard.

export type AvoidingBehavior = 'padding' | undefined;

/** Both platforms pad: the system no longer resizes the window for us on Android. */
export function keyboardAvoidingBehavior(): AvoidingBehavior {
  return 'padding';
}

/** Room kept under a focused box for its message and a finger's width of air. */
export const KEYBOARD_REVEAL_MARGIN = 64;

/**
 * The scroll offset that puts a box fully above the keyboard, or null when it already is.
 * `contentY` is the box's top inside the scrolled content, `visibleHeight` the height of the scroll
 * view that is left above the keyboard. Never scrolls up: a box already clear stays where it is.
 */
export function offsetToRevealBox(input: {
  contentY: number;
  boxHeight: number;
  offset: number;
  visibleHeight: number;
  margin?: number;
}): number | null {
  const { contentY, boxHeight, offset, visibleHeight, margin = KEYBOARD_REVEAL_MARGIN } = input;
  if (![contentY, boxHeight, offset, visibleHeight].every(Number.isFinite) || visibleHeight <= 0) {
    return null;
  }
  const bottom = contentY + boxHeight + margin;
  if (bottom <= offset + visibleHeight) return null;
  // A box taller than the space left shows its top, not its bottom.
  const target = Math.min(bottom - visibleHeight, contentY);
  return target > offset ? target : null;
}
