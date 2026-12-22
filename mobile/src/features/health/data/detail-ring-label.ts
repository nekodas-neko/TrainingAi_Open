/**
 * The word under a detail screen's score ring. The ring is narrow and shrinks its label
 * to 70%, so "Readiness Score" was cut to "Readiness …"; the screen's title already says it is a
 * score, so the label is the title alone (#4345).
 */
export function detailRingLabel(title: string): string {
  return title;
}
