import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { FRIEND_FIGURES, SAVED_MEAL_FIGURES, TRAINER_SEES } from '@trainingai/shared/sharing/what-others-see';
import type { Friendship } from '../src/features/social/data/models.ts';
import type { TrainerRelationshipRow } from '../src/features/trials/data/trainer-models.ts';
import {
  WHO_SEES_NOTE,
  acceptedFriends,
  friendsStatement,
  joinList,
  manageLabel,
  mealsStatement,
  traineesStatement,
  trainerCounts,
  trainersStatement,
} from '../src/features/social/data/who-sees-what.ts';
import { MOVED_TRIALS, TRIALS, joinedScreen, trialById } from '../src/features/trials/registry.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, pull, reads, refreshed, userId } from './fixtures/trials-group-a-stubs.ts';

// #4612: Who sees what is no longer a Trial. It is an always-on row at the bottom of Friends, with the counts of who
// sees which figures of yours (#4840). Made-up people throughout.
const ME = '00000000-0000-4000-8000-000000000001';
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const friend = (n: number, status: 'accepted' | 'pending' = 'accepted'): Friendship => ({
  id: UUID(200 + n),
  requesterId: ME,
  addresseeId: UUID(n),
  status,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  otherUser: { id: UUID(n), displayName: `Friend ${n}`, name: null, avatar: null, friendCode: null, equippedTitle: null },
});
const rel = (n: number, side: 'trainer' | 'trainee', status: 'pending' | 'accepted' | 'revoked' = 'accepted'): TrainerRelationshipRow => ({
  id: UUID(300 + n),
  trainerId: side === 'trainer' ? ME : UUID(n),
  traineeId: side === 'trainer' ? UUID(n) : ME,
  status,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  otherUser: { id: UUID(n), displayName: `Person ${n}`, name: null, avatar: null },
});

test('friends: the count is of accepted friends, and the figures are the shared description’s, in its order', () => {
  assert.equal(acceptedFriends([friend(2), friend(3), friend(4, 'pending')]), 2);
  assert.equal(acceptedFriends(undefined), 0);
  assert.equal(
    friendsStatement(4).text,
    `4 friends see your ${joinList(FRIEND_FIGURES)}.`,
  );
  assert.match(friendsStatement(4).text, /^4 friends see your records, sessions, volume, streak, level/);
  // The profile also sends the progress figures behind each achievement, and the time of each finished workout.
  assert.match(friendsStatement(2).text, /your squat, bench and deadlift one-rep maxes/);
  assert.doesNotMatch(friendsStatement(2).text, /food|calorie|sleep|steps|weighed|7am|9pm/);
  assert.match(friendsStatement(2).text, /the time of each finished workout/);
  assert.equal(friendsStatement(1).text.startsWith('1 friend sees your '), true);
  assert.equal(friendsStatement(0).text, 'No friends see your figures yet.');
  assert.equal(friendsStatement(2).manage, 'friends');
});

test('saved meals: on says how many friends can see them, off says none can, and with no friends it says so', () => {
  assert.equal(mealsStatement(1, true).text, '1 friend can see your saved meals (you turned it on).');
  assert.equal(mealsStatement(3, true).text, '3 friends can see your saved meals (you turned it on).');
  assert.equal(mealsStatement(3, false).text, 'No friend can see your saved meals. Sharing is off.');
  assert.match(mealsStatement(0, true).text, /you have no friends yet/);
  assert.equal(mealsStatement(2, true).manage, 'nutrition');
  assert.deepEqual(SAVED_MEAL_FIGURES, ['saved meals']);
});

test('trainers and trainees: counts of accepted people, with what each sees from the shared description', () => {
  assert.equal(trainersStatement(1).text, `1 person trains you and sees only the programs they sent: ${joinList(TRAINER_SEES)}.`);
  assert.match(trainersStatement(2).text, /^2 people train you and see only the programs they sent/);
  assert.equal(trainersStatement(0).text, 'Nobody trains you.');
  assert.match(traineesStatement(2).text, /^You train 2 people; you see only the programs you sent them: /);
  assert.equal(traineesStatement(0).text, 'You do not train anyone.');
  assert.equal(trainersStatement(1).manage, 'training');
  const counts = trainerCounts(
    { asTrainer: [rel(2, 'trainer'), rel(3, 'trainer'), rel(4, 'trainer', 'pending'), rel(5, 'trainer', 'revoked')], asTrainee: [rel(6, 'trainee'), rel(7, 'trainee', 'pending')] },
    ME,
  );
  assert.deepEqual(counts, { trainers: 1, trainees: 2 });
  assert.deepEqual(trainerCounts(null, ME), { trainers: 0, trainees: 0 });
});

test('the lines carry counts only: no name and no id, and the figures come from the description, not from text in the page', () => {
  const all = [friendsStatement(4), mealsStatement(4, true), trainersStatement(1), traineesStatement(2)].map((s) => s.text).join(' ');
  assert.doesNotMatch(all, /Friend \d|Person \d|0000-4000/);
  assert.match(WHO_SEES_NOTE, /only reads: it changes nothing/);
  for (const label of Object.values(manageLabel)) assert.match(label, /^Open /);
});

// ── where it lives ────────────────────────────────────────────────────────────────────────────────────────────
test('it is no longer a Trial: the hub lists it as moved to Friends, and its old route opens the new screen', () => {
  assert.equal(trialById('who-sees-what'), null);
  assert.equal(TRIALS.some((t) => (t.screen as string) === 'more-trial-who-sees-what'), false);
  const moved = MOVED_TRIALS.find((m) => m.id === 'who-sees-what');
  assert.equal(moved?.name, 'Who sees what');
  assert.equal(moved?.place, 'friends');
  assert.match(moved!.went, /bottom/);
  assert.equal(joinedScreen('more-trial-who-sees-what'), 'who-sees-what');
});

// ── the screen, rendered ──────────────────────────────────────────────────────────────────────────────────────
const stubs = here('./trials-group-a-stubs.ts');
const dom = await loadDom([
  {
    from: here('../../src/features/social/screens/WhoSeesWhatScreen.tsx'),
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../trials/components/InlineRetry',
      '../data/models',
      '../../nutrition/data/meal-sharing',
    ],
  },
  { from: here('../../src/features/trials/components/ReadFailedCard.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
]);
const { WhoSeesWhatScreen } = await import('../src/features/social/screens/WhoSeesWhatScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-stop]')].map((node) => node.getAttribute('aria-label'));
const opened: string[] = [];
const mount = () =>
  dom.act(async () =>
    dom.root.render(
      dom.h(WhoSeesWhatScreen, {
        onBack: () => {},
        openFriends: () => void opened.push('friends'),
        openNutrition: () => void opened.push('nutrition'),
        openTraining: () => void opened.push('training'),
      }),
    ),
  );
const FRIENDS = '/api/friends';
const RELATIONSHIPS = '/api/trainer/relationships';
const SHARING = '/api/user/preferences';
const give = (over: { friends?: Friendship[]; asTrainer?: unknown[]; asTrainee?: unknown[]; sharing?: boolean } = {}) => {
  reads.set(FRIENDS, { data: { friendships: over.friends ?? [] } });
  reads.set(RELATIONSHIPS, { data: { asTrainer: over.asTrainer ?? [], asTrainee: over.asTrainee ?? [] } });
  reads.set(SHARING, { data: { shareMealLibrary: over.sharing ?? false } });
};

beforeEach(() => {
  reads.clear();
  asked.length = 0;
  refreshed.length = 0;
  opened.length = 0;
  pull.current = null;
  userId.current = ME;
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('rendered, full history: friends, meals on, a trainer and trainees, each line one TalkBack stop, each with its own button', async () => {
  give({
    friends: [friend(2), friend(3), friend(4), friend(5), friend(6, 'pending')],
    sharing: true,
    asTrainer: [rel(7, 'trainer'), rel(8, 'trainer')],
    asTrainee: [rel(9, 'trainee')],
  });
  await mount();
  assert.match(text(), /4 friends see your records, sessions, volume/);
  assert.match(text(), /4 friends can see your saved meals \(you turned it on\)\./);
  assert.match(text(), /1 person trains you and sees only the programs they sent/);
  assert.match(text(), /You train 2 people; you see only the programs you sent them/);
  assert.equal(stops().length, 4, 'four lines, four stops');
  assert.ok(stops().some((label) => label?.startsWith('4 friends see your')));
  assert.doesNotMatch(text(), /Friend \d|Person \d|0000-4000/, 'counts only');
  await dom.click('Open Friends');
  await dom.click('Open Nutrition');
  const training = [...doc().querySelectorAll('button')].filter((b) => b.textContent === 'Open Training others');
  assert.equal(training.length, 2, 'both trainer lines point to Training others');
  await dom.click('Open Training others');
  assert.deepEqual(opened, ['friends', 'nutrition', 'training']);
});

test('rendered: meal sharing off says no friend can see the saved meals', async () => {
  give({ friends: [friend(2), friend(3)], sharing: false });
  await mount();
  assert.match(text(), /No friend can see your saved meals\. Sharing is off\./);
});

test('rendered, one friend with sharing on, trainer and trainee both', async () => {
  give({ friends: [friend(2)], sharing: true, asTrainer: [rel(3, 'trainer')], asTrainee: [rel(4, 'trainee')] });
  await mount();
  assert.match(text(), /1 friend sees your records/);
  assert.match(text(), /1 friend can see your saved meals \(you turned it on\)\./);
  assert.match(text(), /1 person trains you and sees only/);
  assert.match(text(), /You train 1 person; you see only/);
});

test('rendered, empty: no friends, nobody trains you, you train no one', async () => {
  give();
  await mount();
  assert.match(text(), /No friends see your figures yet\./);
  assert.match(text(), /No friend can see your saved meals\. Sharing is off\./);
  assert.match(text(), /Nobody trains you\./);
  assert.match(text(), /You do not train anyone\./);
  assert.doesNotMatch(text(), /Couldn’t load/);
});

test('rendered: a failed friends read says the count is not known, leaves the trainer lines, and its Retry re-reads the friends', async () => {
  give({ asTrainer: [rel(3, 'trainer')] });
  reads.set(FRIENDS, { error: 'down' });
  await mount();
  assert.match(text(), /Couldn’t load your friends, so the count is not known\./);
  assert.match(text(), /Couldn’t load your friends, so who can see your saved meals is not known\./);
  assert.doesNotMatch(text(), /No friends see your figures yet/, 'a count that is not known is not zero');
  assert.match(text(), /You train 1 person/);
  const retries = [...doc().querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === 'Retry your friends');
  assert.equal(retries.length, 2, 'each Retry names what it re-reads');
  await dom.click('Retry');
  assert.ok(refreshed.includes(FRIENDS));
});

test('rendered: a failed trainer list leaves the friend lines, a failed sharing setting leaves the friend count, and each Retry re-reads its own', async () => {
  give({ friends: [friend(2)] });
  reads.set(RELATIONSHIPS, { error: 'down' });
  reads.set(SHARING, { error: 'down' });
  await mount();
  assert.match(text(), /1 friend sees your records/);
  assert.match(text(), /Couldn’t load your meal-sharing setting\./);
  assert.match(text(), /Couldn’t load your trainers\./);
  assert.match(text(), /Couldn’t load the people you train\./);
  assert.doesNotMatch(text(), /Nobody trains you|You do not train anyone|Sharing is off/);
  for (const [name, path] of [
    ['Retry your meal-sharing setting', SHARING],
    ['Retry your trainers', RELATIONSHIPS],
    ['Retry the people you train', RELATIONSHIPS],
  ]) {
    refreshed.length = 0;
    const button = [...doc().querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name)!;
    await dom.act(async () => void button.click());
    assert.deepEqual(refreshed, [path], name);
  }
});

test('rendered: still reading shows a placeholder, never a count', async () => {
  reads.set(RELATIONSHIPS, { loading: true });
  reads.set(FRIENDS, { loading: true });
  reads.set(SHARING, { loading: true });
  await mount();
  assert.ok(doc().querySelector('[data-ui="Skeleton"]'));
  assert.doesNotMatch(text(), /No friends|Nobody|do not train|Couldn’t load/);
});

test('rendered: every read failing shows the shared failed-read card with Retry that re-reads all three', async () => {
  for (const path of [FRIENDS, RELATIONSHIPS, SHARING]) reads.set(path, { error: 'down' });
  await mount();
  assert.match(text(), /Couldn’t load who sees what/);
  await dom.click('Retry');
  assert.deepEqual([...refreshed].sort(), [FRIENDS, RELATIONSHIPS, SHARING].sort());
});

test('rendered: it needs no switch. With no friends and no trainer it asks for the three reads, and one pull re-reads each once', async () => {
  give();
  await mount();
  assert.deepEqual([...new Set(asked)].sort(), [FRIENDS, RELATIONSHIPS, SHARING].sort());
  await dom.act(async () => pull.current?.());
  assert.deepEqual([...refreshed].sort(), [FRIENDS, RELATIONSHIPS, SHARING].sort());
  refreshed.length = 0;
  await dom.click('Status retry');
  assert.deepEqual([...refreshed].sort(), [FRIENDS, RELATIONSHIPS, SHARING].sort());
});
