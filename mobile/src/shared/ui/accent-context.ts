import { createContext } from 'react';

/** True inside a Card that paints an accent wash: muted text there takes the stronger muted token. */
export const OnAccentContext = createContext(false);
