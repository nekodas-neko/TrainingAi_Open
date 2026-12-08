// A tabs-style SegmentedControl shares its width between four options or fewer. More than that
// would squash each pill (nine admin tabs were about 46 px wide, "AI usage" wrapped), so each pill
// sizes to its label with padding and a minimum width, and the row scrolls (#4347).
export const SHARED_WIDTH_MAX_OPTIONS = 4;

export function tabPillLayout(optionCount: number) {
  const shared = optionCount <= SHARED_WIDTH_MAX_OPTIONS;
  return { shared, singleLine: !shared };
}
