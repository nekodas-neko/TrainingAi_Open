import { createContext, useContext, type PropsWithChildren } from 'react';

const Context = createContext<(() => void) | null>(null);

/** Lets a Trial's screen send the person to the Trials hub without every screen passing it down (#4768). */
export function OpenTrialsProvider({ open, children }: PropsWithChildren<{ open: () => void }>) {
  return <Context.Provider value={open}>{children}</Context.Provider>;
}
/** The way to the Trials hub, or null where no screen has offered one. */
export function useOpenTrials() {
  return useContext(Context);
}
