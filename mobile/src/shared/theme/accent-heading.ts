import { contrast } from './custom-accent';
import type { Theme } from './theme';

/** `top` over `base` at `alpha`, both `#rrggbb`. */
export function blendHex(top: string, base: string, alpha: number): string {
  const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5]
    .map((at) => Math.round(channel(top, at) * alpha + channel(base, at) * (1 - alpha)))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * The strongest end of an accented card's wash, as Card.tsx paints it in light: the raised colour
 * at 88% (`e0`) over the page, then the accent at 30% at the top-left corner.
 */
export function accentWash(accent: string, colors: Pick<Theme['colors'], 'raised' | 'background'>) {
  return blendHex(accent, blendHex(colors.raised, colors.background, 0xe0 / 255), 0.3);
}

/**
 * The colour for a heading or label drawn in a card's accent. Dark gets the accent back unchanged.
 * Light darkens it, keeping the hue, until it reaches 4.5:1 on the card's strongest wash.
 */
export function accentHeadingColor(
  accent: string,
  theme: Pick<Theme, 'mode' | 'colors'>,
  minimum = 4.5,
): string {
  if (theme.mode === 'dark' || !/^#[\da-f]{6}$/i.test(accent)) return accent;
  const wash = accentWash(accent, theme.colors);
  let color = accent.toLowerCase();
  for (let keep = 99; keep >= 0 && contrast(color, wash) < minimum; keep -= 1) {
    color = blendHex(accent, '#000000', keep / 100);
  }
  return color;
}
