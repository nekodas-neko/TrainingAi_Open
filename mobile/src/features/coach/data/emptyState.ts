import type { CoachScope } from './models.ts';

const CONFIRM = 'nothing changes without you confirming it.';
/**
 * The empty conversation's line for each scope, saying only what that scope can do (#4405). The
 * nutrition scope reads food and the meal plan and can change nutrition targets and goals, never the
 * program (`lib/coach/scopes.ts`).
 */
export const EMPTY_STATE_LINE: Record<CoachScope, string> = {
  general: `I can look at your data, explain something, or change your program — ${CONFIRM}`,
  nutrition: `I can look at what you eat, explain something, or change your nutrition targets and goals — ${CONFIRM}`,
};
