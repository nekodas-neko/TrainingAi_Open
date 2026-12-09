// A tabs-style SegmentedControl shares its width between four options or fewer. More than that
// would squash each pill (nine admin tabs were about 46 px wide, "AI usage" wrapped), so each pill
// sizes to its label with padding and a minimum width, and the row scrolls (#4347).
export const SHARED_WIDTH_MAX_OPTIONS = 4;

export function tabPillLayout(optionCount: number) {
  const shared = optionCount <= SHARED_WIDTH_MAX_OPTIONS;
  return { shared, singleLine: !shared };
}

/**
 * A many-option row sits inside a screen gutter, so the last tab that fits ends exactly at the
 * gutter and nothing says the row scrolls (#4383). Letting the scroll area run out to the screen
 * edge, with the gutter kept as padding inside it, makes that tab cut by the edge. Null for the
 * two-to-four-option form, which never scrolls and stays as it is.
 */
export function tabRowBleed(optionCount: number, gutter: number) {
  if (tabPillLayout(optionCount).shared || !(gutter > 0)) return null;
  return {
    style: { marginHorizontal: -gutter },
    contentContainerStyle: { paddingHorizontal: gutter },
  };
}
