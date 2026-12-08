/** What the Coach screen showed on one render, as far as a screen reader is concerned. */
export type CoachSpoken = {
  busy: boolean;
  /** The sentence on the error card, or null. */
  error: string | null;
  /** The text of the newest Coach reply, or null. */
  reply: string | null;
};

const SNIPPET = 200;

function snippet(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= SNIPPET) return flat;
  const cut = flat.slice(0, SNIPPET);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1))}…`;
}

/**
 * What to announce between two renders, or null: a new error sentence, or a reply that has just
 * finished (busy turned off with a reply in hand). Never on the first render, so opening a saved
 * conversation stays quiet.
 */
export function coachAnnouncement(previous: CoachSpoken | undefined, next: CoachSpoken): string | null {
  if (!previous) return null;
  if (next.error && next.error !== previous.error) return `Coach: ${next.error}`;
  if (previous.busy && !next.busy && !next.error && next.reply) {
    const text = snippet(next.reply);
    return text ? `Coach replied: ${text}` : null;
  }
  return null;
}
