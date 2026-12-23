import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-friends-catch-up-stubs.ts';

// #4995 item 3: empty states that told someone to do something they could not.
const stubs = here('./dead-end-stubs-4995.ts');
const screen = (name: string) => ({
  from: here(`../../src/features/trials/screens/${name}.tsx`),
  to: stubs,
  specifiers: [
    '../../../shared/ui',
    '../../../shared/theme/ThemeProvider',
    '../../workouts/WorkoutProvider',
    '../data/useTrials',
    '../data/useTrialResource',
    '../data/useFriendChallenges',
    '../components/ChallengeCards',
    '../components/InlineRetry',
    '../components/TrialOff',
    '../components/TrialLinks',
    '../components/SinceSection',
    '../components/MilestonesSection',
  ],
});
const dom = await loadDom([screen('TeamWeekCatchUpTrialScreen'), screen('FriendChallengesTrialScreen'), screen('FriendsWeekTrialScreen')]);
const { FriendChallengesTrialScreen } = await import('../src/features/trials/screens/FriendChallengesTrialScreen.tsx');
const { FriendsWeekTrialScreen } = await import('../src/features/trials/screens/FriendsWeekTrialScreen.tsx');
const { TeamWeekCatchUpTrialScreen } = await import('../src/features/trials/screens/TeamWeekCatchUpTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const render = async (component: unknown) => {
  await dom.act(async () => dom.root.render(dom.h(component, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  reset();
});
after(async () => dom.act(async () => dom.root.render(null)));

test('the team week card names the Trial that shows the swords', async () => {
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: '2026-12-10T00:00:00Z' } };
  await render(TeamWeekCatchUpTrialScreen);
  assert.match(text(), /turn on the Friends’ challenges Trial, then go to More → Friends → Manage/);
});

const emptyReads = () => {
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: '2026-12-10T00:00:00Z' } };
  control.reads['/api/friends/leaderboard'] = { data: { entries: [] } };
  control.reads['/api/friends/feed'] = { data: { events: [], users: {} } };
};

for (const [name, component] of [
  ['Friends’ challenges', FriendChallengesTrialScreen],
  ['Friends’ week', FriendsWeekTrialScreen],
] as const) {
  test(`${name}: the empty card opens Friends`, async () => {
    emptyReads();
    await render(component);
    await dom.click('Open Friends');
    assert.deepEqual(control.opened, ['friends']);
    await dom.act(async () => dom.root.render(null));
    control.linksOffered = false;
    await render(component);
    assert.equal(text().includes('Open Friends'), false, 'no button where no screen offers one');
  });
}
