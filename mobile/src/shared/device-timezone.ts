/** The phone's own timezone: the fallback wherever the signed-in account has none yet. */
export const deviceTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
