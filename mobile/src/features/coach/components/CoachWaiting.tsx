import { useEffect, useRef, useState } from 'react';
import { AppText } from '../../../shared/ui';
import { steadyLine, THINKING_TEXT } from '../data/waiting-line';

/** The waiting line. Mounted only while a reply is on its way, so each reply starts at "Thinking…". */
export function CoachWaiting({ line }: { line: string }) {
  const [shown, setShown] = useState(() => ({ text: THINKING_TEXT, since: Date.now() }));
  const due = useRef({ line, since: Date.now() });
  if (due.current.line !== line) due.current = { line, since: Date.now() };
  useEffect(() => {
    const next = steadyLine(shown, line, due.current.since, Date.now());
    if (next.shown !== shown) {
      setShown(next.shown);
      return;
    }
    if (next.waitMs === null) return;
    const timer = setTimeout(() => setShown({ text: line, since: Date.now() }), next.waitMs);
    return () => clearTimeout(timer);
  }, [line, shown]);
  // Polite: TalkBack reads it when the words change, and only then.
  return (
    <AppText variant="caption" tone="muted" accessibilityLiveRegion="polite">
      {shown.text}
    </AppText>
  );
}
