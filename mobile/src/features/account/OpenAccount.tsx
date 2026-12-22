import { createContext, useContext, type PropsWithChildren } from 'react';

const Context = createContext<(() => void) | null>(null);

/** Lets a shared signed-out card open the Account screen without every caller passing it down (#4372). */
export function OpenAccountProvider({ open, children }: PropsWithChildren<{ open: () => void }>) {
  return <Context.Provider value={open}>{children}</Context.Provider>;
}
/** The way to the Account screen, or null where no screen has offered one. */
export function useOpenAccount() {
  return useContext(Context);
}
