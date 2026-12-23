import type { ReactNode } from 'react';

/** What each tab of Meals and timing is handed: the way back, and the tab switch it draws above its own content. */
export type MealsTabProps = { onBack: () => void; tabs: ReactNode };
