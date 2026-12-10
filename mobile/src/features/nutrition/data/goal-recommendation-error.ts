import { ApiError, aiFailureText } from '../../account/api/client.ts';

export const GOAL_REVIEW_FAILED =
  'Could not review goals. Check your height, weight, sex, date of birth and fitness goal in Profile.';

/** A server error is not the person's profile: say so, and that a second try is fine. */
export const GOAL_REVIEW_TRY_AGAIN =
  'Could not review goals right now. Nothing was saved. Try again in a moment.';

export function goalReviewError(cause: unknown) {
  const text = aiFailureText(cause, GOAL_REVIEW_FAILED);
  if (text === GOAL_REVIEW_FAILED && cause instanceof ApiError && cause.status >= 500) {
    return GOAL_REVIEW_TRY_AGAIN;
  }
  return text;
}
