import { plural } from '@trainingai/shared/format/plural';
import { FRIEND_FIGURES, TRAINER_SEES } from '@trainingai/shared/sharing/what-others-see';
import type { Friendship } from './models.ts';
import { peopleGroups } from '../../trials/data/trainer-view.ts';
import type { TrainerRelationshipRow } from '../../trials/data/trainer-models.ts';

/**
 * Who sees what (#4840): plain counts of who can see which figures of yours. It reveals nothing new: the counts come from
 * the friends list, the trainer relationships and your own meal-sharing setting, and what each kind of person sees comes
 * from the one shared description of what the routes return (`packages/shared/src/sharing/what-others-see.ts`).
 * Only accepted friends and trainers are counted; a request nobody has answered sees nothing.
 */
export type ManageScreen = 'friends' | 'nutrition' | 'training';

export type Statement = {
  key: 'friends' | 'meals' | 'trainers' | 'trainees';
  text: string;
  /** The existing screen where this is managed. */
  manage: ManageScreen;
};

/** "records, sessions and volume": the list read aloud, so the last two are joined with "and". */
export const joinList = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** Accepted friends only: a request that is still waiting sees nothing of you. */
export const acceptedFriends = (friendships: readonly Friendship[] | undefined): number =>
  (friendships ?? []).filter((row) => row.status === 'accepted' && row.requesterId !== row.addresseeId).length;

export const friendsStatement = (friends: number): Statement => ({
  key: 'friends',
  manage: 'friends',
  text:
    friends === 0
      ? 'No friends see your figures yet.'
      : `${plural(friends, 'friend sees', 'friends see')} your ${joinList(FRIEND_FIGURES)}.`,
});

/** Meal sharing is one switch for every friend: when it is on, each accepted friend can see the saved meals. */
export const mealsStatement = (friends: number, sharing: boolean): Statement => ({
  key: 'meals',
  manage: 'nutrition',
  text: !sharing
    ? 'No friend can see your saved meals. Sharing is off.'
    : friends === 0
      ? 'Your saved meals are shared with friends (you turned it on), and you have no friends yet.'
      : `${plural(friends, 'friend can', 'friends can')} see your saved meals (you turned it on).`,
});

export const trainersStatement = (trainers: number): Statement => ({
  key: 'trainers',
  manage: 'training',
  text:
    trainers === 0
      ? 'Nobody trains you.'
      : `${plural(trainers, 'person trains', 'people train')} you and ${trainers === 1 ? 'sees' : 'see'} only the programs they sent: ${joinList(TRAINER_SEES)}.`,
});

export const traineesStatement = (trainees: number): Statement => ({
  key: 'trainees',
  manage: 'training',
  text:
    trainees === 0
      ? 'You do not train anyone.'
      : `You train ${plural(trainees, 'person', 'people')}; you see only the programs you sent them: ${joinList(TRAINER_SEES)}.`,
});

/** The people on each side of a trainer relationship, accepted only. */
export function trainerCounts(
  data: { asTrainer: TrainerRelationshipRow[]; asTrainee: TrainerRelationshipRow[] } | null,
  userId: string | null,
): { trainers: number; trainees: number } {
  const groups = peopleGroups(data, userId);
  return { trainers: groups.trainers.length, trainees: groups.trainees.length };
}

/** What the page says about its limits: who is counted, and that it only reads. */
export const WHO_SEES_NOTE =
  'Counts of accepted friends and trainers only; a request nobody has answered sees nothing. This page only reads: it changes nothing, and the switches are on the screens it points to.';

export const manageLabel: Record<ManageScreen, string> = {
  friends: 'Open Friends',
  nutrition: 'Open Nutrition',
  training: 'Open Training others',
};

/** What the button's destination is for, said once to TalkBack with the line it belongs to. */
export const manageHint: Record<ManageScreen, string> = {
  friends: 'Friends is on the More tab, where you can remove a friend.',
  nutrition: 'Meal sharing is a switch in Nutrition settings.',
  training: 'Training others is where you end a trainer or trainee relationship.',
};
