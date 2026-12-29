import { createContext } from 'react';

/**
 * Set inside a tinted surface: muted text there takes the stronger muted token. A Card that paints an
 * accent wash gives its accent, so coloured words and icons take a shade that reads on that wash.
 */
export const OnAccentContext = createContext<boolean | string>(false);
