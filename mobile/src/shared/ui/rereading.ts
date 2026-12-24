import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';

/** What a screen reader hears, and the label of the spinner, while a figure is read again (#4522). */
export const BEING_READ_AGAIN = 'Being read again';

let said: number | null = null;

/**
 * Says `BEING_READ_AGAIN` once per episode. Home and Nutrition can both be mounted over the same
 * view, so the episode already said is remembered here and not by one spinner.
 */
export function useRereadingAnnouncement(episode: number | null | undefined) {
  useEffect(() => {
    if (episode == null || episode === said) return;
    said = episode;
    AccessibilityInfo.announceForAccessibility(BEING_READ_AGAIN);
  }, [episode]);
}
