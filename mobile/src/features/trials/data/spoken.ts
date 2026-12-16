/** How the Trials join what is shown into what TalkBack reads (#4825): one stop per row, one per card. */
export const spokenRow = (label: string, text: string) => `${label}: ${text}`;

/** The parts of a card read as sentences, in the order they are shown; an empty part is left out. */
export function spokenCard(...parts: readonly (string | null | undefined | false)[]): string {
  return parts
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .map((part) => part.trim().replace(/[.]$/, ''))
    .join('. ')
    .concat('.');
}

/** A repeated button's name with the thing it belongs to: "Retry streaks". */
export const retryLabel = (what: string) => `Retry ${what}`;
