import { textScale } from '../../../shared/theme/text-scale.ts';

// #4155 review: the rest screen that asks how a set felt keeps the question and the timer above the
// fold. These are the two sizes it gives up for that, and the rule for "the buttons were in view".

/** The rest ring while the question shows; 180 otherwise. Its number stays the largest text. */
export const ASKING_RING = 140;
/** Above this text size two rows of set chips push the timer off the screen. */
const ONE_ROW_TEXT_SCALE = 1.15;

/**
 * Large text takes the one row only while a question is on the page. Decided by that, the sets and the
 * text size alone, so a tap never changes the row's shape.
 */
export const chipsInOneRow = (sets: number, fontScale: number, asking: boolean) =>
  sets > 6 || (asking && textScale(fontScale) > ONE_ROW_TEXT_SCALE);

/** The spacing of the chips and the question card, as steps of the theme's scale. */
export const restSpacing = {
  chipGap: 'sm',
  chipLineGap: 'xs',
  cardPadding: 'md',
  cardLineGap: 'xs',
  /** Between the card, the next set and the timer. */
  askingGap: 'sm',
} as const;

/** How the set chips are laid out: how many across, or one row, and each chip's padding. */
export function chipLayout(sets: number, fontScale: number, asking: boolean) {
  const many = chipsInOneRow(sets, fontScale, asking);
  const columns = sets <= 4 ? 2 : 3;
  return { many, columns, padding: !many && columns === 3 ? ('sm' as const) : ('md' as const) };
}

type Measurable = {
  measureInWindow: (done: (x: number, y: number, width: number, height: number) => void) => void;
};

/** Calls `seen` when the whole of `target` lies inside `viewport`, less its padding. */
export function checkInView(
  target: Measurable | null,
  viewport: Measurable | null,
  padding: number,
  seen: () => void,
) {
  viewport?.measureInWindow((_x, top, _width, height) => {
    target?.measureInWindow((_left, y, _w, own) => {
      if (own > 0 && y >= top + padding - 1 && y + own <= top + height - padding + 1) seen();
    });
  });
}

/**
 * Calls `seen` the first time `check` finds its target, looking every `everyMs` until then. Once only:
 * a save that fails is tried again by the next run, on a workout change, never by the timer.
 */
export function watchUntilSeen(
  check: (found: () => void) => void,
  seen: () => void,
  everyMs: number,
) {
  let done = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    done = true;
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const look = () =>
    check(() => {
      if (done) return;
      stop();
      seen();
    });
  timer = setInterval(look, everyMs);
  look();
  return stop;
}
