import { CHALLENGE_DAYS } from '@trainingai/shared/validation/friend-challenges';
import { TRAINER_SEES } from '@trainingai/shared/sharing/what-others-see';
import { friendsTabSpoken, unseenLabel } from '../../trials/data/friend-reactions.ts';
import { peopleGroups, personName } from '../../trials/data/trainer-view.ts';
import type { ChallengeSummary } from '../../trials/data/friend-challenges.ts';
import type { TrainerRelationshipRow } from '../../trials/data/trainer-models.ts';
import { TRIALS, type TrialId } from '../../trials/registry.ts';
import { friendName, pendingRequests, type Friendship } from './models.ts';
import { waitingProgramLinks, type ProgramLink, type ProgramLinksData } from './program-links.ts';

type Person = { key: string; name: string; avatar: string | null; line: string };
/** One thing another person is waiting on an answer to. */
export type Waiting = Person &
  (
    | { kind: 'trainer'; row: TrainerRelationshipRow }
    | { kind: 'challenge'; challenge: ChallengeSummary }
    | { kind: 'friend'; row: Friendship }
    | { kind: 'programs'; link: ProgramLink }
  );

/** Trainer and program requests, challenge invites and friend requests waiting on `userId`, from the lists the server sent. */
export function waitingItems({
  userId,
  friendships,
  relationships,
  challenges,
  programLinks = null,
}: {
  userId: string | null;
  friendships: readonly Friendship[] | undefined;
  relationships: { asTrainer: TrainerRelationshipRow[]; asTrainee: TrainerRelationshipRow[] } | null;
  challenges: readonly ChallengeSummary[] | undefined;
  programLinks?: ProgramLinksData | null;
}): Waiting[] {
  if (!userId) return [];
  const rows = [...(friendships ?? [])];
  const avatarOf = (id: string | null) =>
    rows.find((row) => row.status === 'accepted' && row.otherUser.id === id)?.otherUser.avatar ?? null;
  return [
    ...peopleGroups(relationships, userId).incoming.map(
      (row): Waiting => ({
        kind: 'trainer',
        key: `trainer:${row.id}`,
        name: personName(row.otherUser),
        avatar: row.otherUser.avatar,
        line: 'Wants to be your trainer',
        row,
      }),
    ),
    ...waitingProgramLinks(programLinks, userId)
      // Ended with the friendship: a saved request from someone no longer a friend is not shown.
      .filter((link) => !friendships || rows.some((row) => row.status === 'accepted' && row.otherUser.id === link.senderId))
      .map(
        (link): Waiting => ({
          kind: 'programs',
          key: `programs:${link.id}`,
          name: personName(link.otherUser),
          avatar: link.otherUser.avatar,
          line: 'Wants to send you programs',
          link,
        }),
      ),
    ...(challenges ?? [])
      .filter((challenge) => challenge.myState === 'invited' && !challenge.finished)
      .map(
        (challenge): Waiting => ({
          kind: 'challenge',
          key: `challenge:${challenge.id}`,
          name: challenge.creatorName,
          avatar: avatarOf(challenge.creatorId),
          line: `Invited you to a ${CHALLENGE_DAYS}-day ${challenge.metric} ${challenge.mode === 'team' ? 'team week' : 'challenge'}`,
          challenge,
        }),
      ),
    ...pendingRequests(rows)
      .incoming.filter((row) => row.addresseeId === userId)
      .map(
        (row): Waiting => ({
          kind: 'friend',
          key: `friend:${row.id}`,
          name: friendName(row),
          avatar: row.otherUser.avatar,
          line: 'Sent you a friend request',
          row,
        }),
      ),
  ];
}

/**
 * The Friends tab's one number. While anything waits it counts exactly the rows of the card under the tab;
 * with nothing waiting it is the new cheers it always was. The two are never added, so the number can be
 * checked against what opens. The spoken label names both.
 */
export function friendsTab(waiting: number, unseen: number) {
  const count = unseenLabel(waiting || unseen);
  const cheers = friendsTabSpoken(unseen).replace(/^Friends(, )?/, '');
  return {
    label: count ? `Friends (${count})` : 'Friends',
    spoken: waiting ? ['Friends', `${waiting} waiting for you`, cheers].filter(Boolean).join(', ') : friendsTabSpoken(unseen),
  };
}

/** What the person reads before agreeing to programs from a friend. */
export const programsReview = (name: string) => ({
  title: `Accept programs from ${name}?`,
  message: `Each one arrives switched off, and it’s yours to use, change or delete. ${name} sees no more of your training than now. You can stop this any time on ${name}’s profile.`,
});

export const programsDecline = (name: string) => ({
  title: `Decline programs from ${name}?`,
  message: `${name} won’t be able to send you programs. They can ask again later.`,
  confirm: 'Decline',
});

/** Where a Trial is, by the name it carries there. */
const inTrials = (id: TrialId) => `under More, Trials, ${TRIALS.find((trial) => trial.id === id)!.name}`;

/** What the person reads before agreeing to a trainer. */
export const trainerReview = (name: string) => ({
  title: `Accept ${name} as your trainer?`,
  message: `${name} will be able to send you programs. A program changes your plan only if you switch it on, though its set schemes are added to yours when it arrives. ${name} sees your name and picture, and of your training only the programs they sent: ${TRAINER_SEES.join(', ')}. Either of you can end it at any time; you do that ${inTrials('people-training')}.`,
});

/** Said once an invite is accepted: the card has gone, so this is the way to what was joined. */
export const joinedChallenge = `You’re in. The scoreboard and Leave are ${inTrials('challenges')}.`;
