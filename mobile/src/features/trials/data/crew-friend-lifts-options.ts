/**
 * The options Crew totals reads each friend's lifts with. A friend's lifts are held in memory only, so leaving the
 * screen drops them (#4874). One constant, used by the screen and by its revisit test, so the test proves the screen.
 */
export const CREW_FRIEND_LIFTS_OPTIONS = { dropOnLeave: true } as const;
