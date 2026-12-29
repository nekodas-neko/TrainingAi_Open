import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import { z } from 'zod';
import { ApiError } from '../../account/api/client.ts';
import { profileSpec } from '../../health/data/models.ts';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';

export const newCodeQuestion = (code: string) =>
  `Your code now, ${code}, stops working straight away. Friends you already have stay.`;

function problem(error: unknown): string {
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  if (error instanceof ApiError && error.status === 429) {
    return 'You’ve made as many new codes as one day allows. Try again tomorrow. Your code hasn’t changed.';
  }
  if (error instanceof ApiError && error.status < 500 && error.status !== 408) {
    return 'Couldn’t make a new code. Your code hasn’t changed.';
  }
  // No answer: the request may or may not have arrived, so this can't say which.
  return 'No answer from TrainingAi. Check your connection. Your old code stays shown until a new one is confirmed.';
}

/**
 * Asks the server to replace this account's friend code (#4943), then reads the code back from the
 * profile, which is what every screen shows it from. Resolves to null, or to what went wrong in plain words.
 */
export async function makeNewFriendCode(resources: WorkoutResources): Promise<string | null> {
  const read = () => resources.load(profileSpec, true).catch(() => undefined);
  const held = () => resources.state(profileSpec).data?.user?.friendCode;
  const before = held();
  let code: string;
  try {
    const answer = await resources.write('POST', '/api/user/friend-code', undefined, [profileSpec.path]);
    code = z.object({ friendCode: z.string().min(1) }).parse(answer).friendCode;
  } catch (error) {
    await read();
    // The answer was lost but the server made the code: the profile now shows a new one.
    return before && held() && held() !== before ? null : problem(error);
  }
  await read();
  const profile = resources.state(profileSpec);
  // The code did change; if the profile can't be read back, the old one must not stay on screen.
  if (profile.error && profile.data) {
    await resources.replace(profileSpec, { ...profile.data, user: { ...profile.data.user, friendCode: code } });
  }
  return null;
}
