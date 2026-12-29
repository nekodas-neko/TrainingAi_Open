import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import { z } from 'zod';
import { ApiError } from '../../account/api/client.ts';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';

/**
 * The opt-in for a friend's meal library (#2218): `shareMealLibrary` on the account's preferences,
 * which the server reads, so a cached copy never widens who can see a meal.
 *
 * It is a statement to other people, so it is the one preference here that is NOT saved on the
 * phone and replayed later. A withdrawal queued while offline would leave the friend's library
 * readable until the phone next connected, and the switch would say "off" the whole time (found
 * reviewing #3404). So the switch shows only what the server has said: what it answered to a read,
 * or to the change just made. A change that does not reach the server is refused, and the switch
 * stays where it was.
 *
 * Its own `partition`, so this view never shares a saved copy with another reader of the
 * preferences, and `cache: () => false`, so no copy of it is ever written to the phone.
 */
export const mealSharingSpec = {
  path: '/api/user/preferences',
  partition: 'meal-sharing',
  ttl: 0,
  cache: () => false,
  schema: z.object({ shareMealLibrary: z.unknown().optional() }).strip(),
};
type Sharing = z.infer<typeof mealSharingSpec.schema>;

/** Strictly `true`, as the route reads it: absent, false or anything else is off. */
export function isSharing(data: Sharing | null | undefined) {
  return data?.shareMealLibrary === true;
}

export class MealSharingNotConfirmed extends Error {
  constructor() {
    super('The server did not confirm the change.');
  }
}

/**
 * The request may have reached the server but its answer did not come back (a timeout, a dropped
 * connection, a gateway error), so sharing may be on or off and the phone cannot say which. The
 * switch goes back to unknown and is read again; nothing claims the change did not happen.
 */
export class MealSharingUnknown extends Error {
  constructor() {
    super('The server may have applied the change, but its answer did not arrive.');
  }
}

/** A refusal the server itself gave (4xx): the change was not applied. Anything else may have been. */
/** The server's own refusals: the switch is unchanged. A 408 is a gateway giving up, which may have passed the write on. */
const REFUSED = new Set([400, 401, 403, 404, 409, 413, 422, 429]);
function wasRefused(cause: unknown) {
  return cause instanceof ApiError && REFUSED.has(cause.status);
}

/**
 * Turns sharing on or off and resolves only when the server has said it is so. The view is replaced
 * with the server's answer (the merged preferences), not with what was asked for.
 */
export async function saveMealSharing(
  resources: Pick<WorkoutResources, 'write' | 'replace' | 'forget' | 'load'>,
  next: boolean,
): Promise<boolean> {
  let response: unknown;
  try {
    response = await resources.write(
      'PATCH',
      mealSharingSpec.path,
      { shareMealLibrary: next },
      [mealSharingSpec.path],
    );
  } catch (cause) {
    if (wasRefused(cause) || isClockFailure(cause)) throw cause;
    // Unknown, not unchanged: drop what the view held and ask the server what it now says.
    await resources.forget(mealSharingSpec);
    await resources.load(mealSharingSpec, true).catch(() => undefined);
    throw new MealSharingUnknown();
  }
  const answered = mealSharingSpec.schema.parse(response);
  await resources.replace(mealSharingSpec, answered);
  if (isSharing(answered) !== next) {
    throw new MealSharingNotConfirmed();
  }
  return next;
}

/** What to say when a change did not reach the server. Turning it off is the one that matters. */
export function mealSharingFailure(next: boolean, cause: unknown) {
  if (isClockFailure(cause)) return CLOCK_MESSAGE;
  if (cause instanceof MealSharingUnknown) {
    // Said after the re-read has finished (`saveMealSharing` awaits it before throwing).
    return 'We could not confirm that change. The switch shows what your account says now; if that is not what you wanted, try again.';
  }
  if (cause instanceof ApiError && cause.status === 429) {
    return 'Too many requests. Wait a moment and try again. Nothing was changed.';
  }
  return next
    ? 'Could not turn this on. Nothing was changed. Check your connection and try again.'
    : 'Could not turn this off, so your friends can still see your meals. Check your connection and try again.';
}
