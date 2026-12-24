import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';

/** What a screen reader hears, and the label of the spinner, while a figure is read again (#4522). */
export const BEING_READ_AGAIN = 'Being read again';

const said = new Set<number>();

/**
 * Says `BEING_READ_AGAIN` once per episode, and each view (a day's budget) has its own. Home and
 * Nutrition can both be mounted over one view, and a person can go back and forth between two marked
 * days, so every episode said is remembered here and not by one spinner.
 */
export function useRereadingAnnouncement(episode: number | null | undefined) {
  useEffect(() => {
    if (episode == null || said.has(episode)) return;
    said.add(episode);
    AccessibilityInfo.announceForAccessibility(BEING_READ_AGAIN);
  }, [episode]);
}
