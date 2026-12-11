export type LiveRegion = 'none' | 'polite' | 'assertive';

/**
 * The live region a text gets: the caller's own when it passed one (even 'none'), else polite for
 * the danger tone, whose red sentence is the only sign of an error, else nothing.
 */
export function textLiveRegion(
  tone: string | undefined,
  callerChoice: LiveRegion | undefined,
): LiveRegion | undefined {
  if (callerChoice !== undefined) return callerChoice;
  return tone === 'danger' ? 'polite' : undefined;
}

/** A field's error line is announced when it appears or changes; a hint is not. */
export function fieldMessageLiveRegion(hasError: boolean): LiveRegion | undefined {
  return hasError ? 'polite' : undefined;
}
