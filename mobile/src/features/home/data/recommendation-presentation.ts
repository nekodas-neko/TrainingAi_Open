import { plural } from '@trainingai/shared/format/plural';
import { daysBetweenDateStrs, formatDateDisplay } from '@trainingai/shared/date-utils';
import { lastTrainedLabel as agoLabel } from '@trainingai/shared/ai-periodization/status-labels';
import type { IconName } from '../../../shared/ui/Icon.tsx';
import { formatSessionLength } from '@trainingai/shared/format/units';

export type SessionFact = { icon: IconName; text: string };

/**
 * recommendation-card.tsx lastSessionDay: "Today", "Yesterday", the weekday inside the last week (a
 * weekday older than that would read as a different day), then the shared "25d ago" wording.
 */
export function lastSessionDayLabel(lastTrained: string | null | undefined, today: string) {
  if (!lastTrained) return '—';
  const days = daysBetweenDateStrs(lastTrained, today);
  // A date that does not parse says nothing; one ahead of today (a clock or timezone step) is today.
  if (!Number.isFinite(days)) return '—';
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days > 1 && days < 7) return formatDateDisplay(lastTrained, 'weekday');
  return agoLabel(days);
}

/**
 * The three facts under the session name, as recommendation-card.tsx prints them: the estimated
 * length (when the session has one), the exercise count, and when it was last trained.
 */
export function sessionFacts(
  session: {
    durationMinutes: number | null;
    exercises: readonly unknown[];
    lastTrained?: string | null;
  },
  today: string,
): SessionFact[] {
  const facts: SessionFact[] = [];
  if (session.durationMinutes !== null)
    facts.push({ icon: 'history', text: `~${formatSessionLength(session.durationMinutes)}` });
  facts.push({ icon: 'workout', text: plural(session.exercises.length, 'exercise', 'exercises') });
  facts.push({
    icon: 'calendarPlain',
    text: `Last: ${lastSessionDayLabel(session.lastTrained, today)}`,
  });
  return facts;
}

/** recommendation-card.tsx draws the soreness chip in this orange, on an 18% wash of it. */
export const SORE_CHIP_COLOR = '#ff6a1a';

/**
 * The soreness chip's text colour. The current app's orange is about 2.6:1 on a light card, so a
 * light theme takes the warning step that reaches 4.5:1 (tests/light-contrast.test.ts).
 */
export function soreChipColor(mode: 'light' | 'dark', warning: string) {
  return mode === 'light' ? warning : SORE_CHIP_COLOR;
}
