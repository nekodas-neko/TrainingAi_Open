export type ConfirmationKind = 'finish' | 'discard' | 'leave' | 'skip';

/** One title per confirm sheet, and a button that says where it goes (#4346). */
export const CONFIRMATION_COPY: Record<ConfirmationKind, { title: string; confirmLabel: string }> = {
  skip: { title: 'Skip this exercise?', confirmLabel: 'Skip exercise' },
  leave: { title: 'Leave this exercise?', confirmLabel: 'Back to session' },
  discard: { title: 'Discard workout?', confirmLabel: 'Discard workout' },
  finish: { title: 'Finish workout?', confirmLabel: 'Save finished workout' },
};
