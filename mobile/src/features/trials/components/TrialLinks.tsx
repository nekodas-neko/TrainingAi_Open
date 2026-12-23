import { createContext, useContext, type PropsWithChildren } from 'react';

/** Where a count on a Trial opens: lists the app already has (#4845). Null where no screen has offered one. */
export type TrialLinks = {
  friends: () => void;
  reactions: () => void;
  challenges: () => void;
};
const Context = createContext<TrialLinks | null>(null);

export function TrialLinksProvider({ links, children }: PropsWithChildren<{ links: TrialLinks }>) {
  return <Context.Provider value={links}>{children}</Context.Provider>;
}
export const useTrialLinks = () => useContext(Context);
