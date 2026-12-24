import type { UndoRefused } from './domains/types'

/**
 * What a refused Undo says. Shared by the Undo route and the history read (#5156), so a row that shows why it
 * has no Undo says what the tap would have.
 */
export const TRAINED_SINCE_UNDO = "You've trained since this change — undoing it now would disagree with a session you've already done."

export function undoRefusalText(result: UndoRefused): string {
  switch (result.reason) {
    case 'not_found': return 'Not found'
    // Usually because a later Coach change is still in effect over this one (Q-468).
    case 'stale': return 'This change is no longer the one in effect — undo the later change first'
    // #4082: another change to this person's lifts held the lock past the wait, or a deadlock was broken.
    case 'busy': return 'Another change to this is still saving. Nothing was changed; try again in a moment.'
    case 'invalid': return result.detail
    default:
      result satisfies never
      return 'This change can no longer be undone'
  }
}
