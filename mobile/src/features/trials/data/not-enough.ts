/**
 * The one way a Trial says it has too little to show a figure (#4825): "Not enough days yet: 4 of at least 7".
 * Six sentence shapes said this before. It always carries what there is and what is needed, and never advises.
 * `within` is an optional trailing scope, such as "in the last 14 nights".
 */
export function notEnough(noun: string, have: number, need: number, within?: string): string {
  return `Not enough ${noun} yet: ${have} of at least ${need}${within ? ` ${within}` : ''}`;
}

/** The same words for the middle of a line or a cell, where a capital would read wrongly. */
export function notEnoughInline(noun: string, have: number, need: number, within?: string): string {
  const text = notEnough(noun, have, need, within);
  return text.charAt(0).toLowerCase() + text.slice(1);
}
