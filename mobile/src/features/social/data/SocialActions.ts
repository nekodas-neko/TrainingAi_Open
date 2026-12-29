import { z } from 'zod';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';
import { ApiError } from '../../account/api/client.ts';
import { friendMealLibraries } from './FriendMealLibraries.ts';
import { ProgramLinkActions } from './ProgramLinkActions.ts';
import { forgetFriendPrograms } from './program-links.ts';
import { reactionsSpec, unseenSpec } from '../../trials/data/friend-reactions.ts';
import { challengesSpec, challengeViews } from '../../trials/data/friend-challenges.ts';
import {
  feedSpec,
  friendProfileSpec,
  friendsSpec,
  friendshipSchema,
  leaderboardSpec,
  type Friendship,
} from './models.ts';
const paths = ['/api/friends', '/api/friends/feed', '/api/friends/leaderboard'];
export class SocialActions {
  private running = false;
  constructor(private resources: WorkoutResources) {}
  async change(
    kind: 'add' | 'accept' | 'decline' | 'remove',
    value: string,
    row?: Friendship,
  ): Promise<string | null> {
    if (this.running) {
      throw new Error('A friend change is already in progress.');
    }
    this.running = true;
    try {
      if (kind === 'add') {
        z.string().trim().min(1).max(320).parse(value);
      }
      if (kind !== 'add' && (!row || row.id !== value)) {
        throw new Error('Refresh your friends and try again.');
      }
      if (
        ['accept', 'decline'].includes(kind) &&
        row?.addresseeId !== this.resources.connection.userId
      ) {
        throw new Error('This request is waiting on your friend.');
      }
      const before = this.resources.state(friendsSpec).data?.friendships ?? [];
      const response = await this.resources.write(
        kind === 'add' ? 'POST' : kind === 'remove' ? 'DELETE' : 'PATCH',
        kind === 'add' ? '/api/friends' : `/api/friends/${z.uuid().parse(value)}`,
        kind === 'add'
          ? { emailOrCode: value.trim() }
          : kind === 'remove'
            ? undefined
            : { action: kind },
        paths,
      );
      // #4756: a send answers the same for a real and a made-up address and carries no friendship.
      // Its words are shown and the list is re-read below, so a request that exists appears there.
      const message =
        kind === 'add' ? z.object({ message: z.string().min(1) }).parse(response).message : null;
      const changed =
        kind === 'accept'
          ? friendshipSchema.parse(
              z.object({ friendship: friendshipSchema }).parse(response).friendship,
            )
          : null;
      if (
        changed &&
        changed.requesterId !== this.resources.connection.userId &&
        changed.addresseeId !== this.resources.connection.userId
      ) {
        throw new Error('The request response belongs to another account.');
      }
      if (kind === 'accept' && (changed?.id !== row?.id || changed?.status !== 'accepted')) {
        throw new Error('Acceptance was not confirmed. Refresh and retry.');
      }
      const next = changed
        ? [...before.filter((item) => item.id !== changed.id), changed]
        : kind === 'add'
          ? before
          : before.filter((item) => item.id !== row!.id);
      const cleanup: Promise<void>[] = [
        this.resources.replace(friendsSpec, { friendships: next }),
      ];
      if ((kind === 'remove' || kind === 'decline') && row) {
        const feed = this.resources.state(feedSpec).data;
        const leaderboard = this.resources.state(leaderboardSpec).data;
        if (feed) {
          cleanup.push(
            this.resources.replace(feedSpec, {
              events: feed.events.filter((event) => event.userId !== row.otherUser.id),
              users: Object.fromEntries(
                Object.entries(feed.users).filter(([id]) => id !== row.otherUser.id),
              ),
            }),
          );
        }
        if (leaderboard) {
          cleanup.push(
            this.resources.replace(leaderboardSpec, {
              entries: leaderboard.entries.filter((entry) => entry.userId !== row.otherUser.id),
            }),
          );
        }
        if (z.uuid().safeParse(row.otherUser.id).success) {
          cleanup.push(this.resources.forget(friendProfileSpec(row.otherUser.id)));
        }
        // #2218: a friend's meal library is not kept past the friendship.
        friendMealLibraries(this.resources).forget(row.id);
        // #4877: nor a program request or permission, nor their name on a received program.
        cleanup.push(forgetFriendPrograms(this.resources, row.otherUser.id), new ProgramLinkActions(this.resources).forgetSends(row.otherUser.id));
        // #4680: nor their reactions, given or received, nor a count that includes them. The server
        // hides them on the next read; this drops the saved copies now, offline too. `forgetViews`
        // reaches the copy on disk even when the Trial screen was never opened this run.
        cleanup.push(
          this.resources.forgetViews([
            { path: reactionsSpec.path },
            { path: unseenSpec(null).path, queryMatches: () => true },
            // #4694: nor a challenge list or scoreboard that names them; one path holds both.
            ...challengeViews(),
          ]),
        );
      }
      const updated = await Promise.allSettled(cleanup);
      await Promise.all([
        this.resources.load(friendsSpec, true),
        this.resources.load(feedSpec, true),
        this.resources.load(leaderboardSpec, true),
        // #4996: the forget above emptied the invites the Waiting card draws; read what the server still holds.
        ...(kind === 'remove' || kind === 'decline' ? [this.resources.load(challengesSpec, true)] : []),
      ]);
      if (updated.some((result) => result.status === 'rejected')) {
        throw new Error(
          'The friendship changed, but some saved views could not be updated. Refresh when connected.',
        );
      }
      return message;
    } catch (error) {
      if (error instanceof ApiError) {
        throw new Error(
          error.status === 429
            ? 'Too many requests. Please wait before trying again.'
            : kind === 'add'
              ? 'Check the email or friend code, and review any existing requests before retrying.'
              : 'Could not update this friendship. Refresh and try again.',
        );
      }
      throw error;
    } finally {
      this.running = false;
    }
  }
}
