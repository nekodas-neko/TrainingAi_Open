/** What a status icon's state was: the sentence behind it and whether it is an error. */
export type StatusDetail = { text: string; isError: boolean } | null;

export function statusDetail(error?: string | null, message?: string | null): StatusDetail {
  if (error) return { text: error, isError: true };
  if (message) return { text: message, isError: false };
  return null;
}

/**
 * What to announce when a status icon's detail changes, or null for nothing: not on first draw
 * (`previous === undefined`), not when the detail is unchanged, not when it clears.
 */
export function statusAnnouncement(
  label: string,
  previous: StatusDetail | undefined,
  next: StatusDetail,
): string | null {
  if (previous === undefined || !next) return null;
  if (previous && previous.text === next.text && previous.isError === next.isError) return null;
  return `${next.isError ? `${label} unavailable` : label}: ${next.text}`;
}
