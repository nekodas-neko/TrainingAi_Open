import type { Theme } from './theme';

/**
 * The fill of a tile or row set into a neutral card. Dark keeps the page colour at `alpha`; in
 * light that colour is white on the card's white, so the tile disappears, and the raised grey is
 * used instead (#4393).
 */
export function insetFill(
  theme: Pick<Theme, 'mode'> & { colors: Pick<Theme['colors'], 'background' | 'raised'> },
  alpha: string,
) {
  return theme.mode === 'light' ? theme.colors.raised : `${theme.colors.background}${alpha}`;
}
