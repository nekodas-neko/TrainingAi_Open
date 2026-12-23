import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control } from './fixtures/waiting-stubs-4996.ts';

// #4996 item 1: requests and invites waiting on this person, at the top of Friends. Made-up people.
const stubs = here('./waiting-stubs-4996.ts');
const src = (path: string) => here(`../../src/features/${path}`);
const dom = await loadDom([
  { from: src('social/components/WaitingCard.tsx'), to: stubs, specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider'] },
  { from: src('social/data/useWaiting.ts'), to: stubs, specifiers: ['../../workouts/data/WorkoutDataProvider'] },
  {
    from: src('trials/components/ChallengeCards.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', './InlineRetry', '../data/useTrialResource'],
  },
]);
const { WaitingCard } = await import('../src/features/social/components/WaitingCard.tsx');
const { useWaiting } = await import('../src/features/social/data/useWaiting.ts');
const { friendsTab } = await import('../src/features/social/data/waiting.ts');

const { TRIALS } = await import('../src/features/trials/registry.ts');
const trialName = (trial: string) => TRIALS.find((row) => row.id === trial)!.name;

const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const me = id(1);
const sam = id(2);
const user = (userId: string, name: string, avatar: string | null = null) => ({ id: userId, displayName: name, name: null, avatar, friendCode: null, equippedTitle: null });
const trainer = { id: id(10), trainerId: sam, traineeId: me, status: 'pending', createdAt: 'x', updatedAt: 'x', otherUser: { id: sam, displayName: 'Sam Test', name: null, avatar: null } };
const invite = { id: id(20), metric: 'sessions', mode: 'compete', target: null, startsOn: '2026-12-01', endsOn: '2026-12-07', myState: 'invited', finished: false, creatorId: sam, creatorName: 'Sam Test', isCreator: false, memberCount: 2 };
const friendRequest = { id: id(30), requesterId: id(3), addresseeId: me, status: 'pending', createdAt: 'x', updatedAt: 'x', otherUser: user(id(3), 'Alex Test') };
const samFriend = { id: id(31), requesterId: sam, addresseeId: me, status: 'accepted', createdAt: 'x', updatedAt: 'x', otherUser: user(sam, 'Sam Test', 'https://example.com/sam.png') };

const server = { trainers: [] as object[], challenges: [] as object[], friendships: [] as object[], sent: [] as string[], refuse: null as unknown, down: null as string | null };
function connect() {
  const values = new Map<string, string>();
  const storage = {
    get: async (k: string) => values.get(k) ?? null,
    set: async (k: string, v: string) => void values.set(k, v),
    remove: async (k: string) => void values.delete(k),
    keys: async (prefix: string) => [...values.keys()].filter((k) => k.startsWith(prefix)),
  };
  const write = async (verb: string, path: string, body?: unknown) => {
    if (server.refuse) throw server.refuse;
    const action = (body as { action?: string } | undefined)?.action;
    server.sent.push(`${verb} ${path}${action ? ` ${action}` : ''}`);
    const parts = path.split('/');
    if (path.startsWith('/api/trainer/relationships/')) {
      server.trainers = [];
      return { relationship: { ...trainer, status: action === 'accept' ? 'accepted' : 'revoked' } };
    }
    if (path.startsWith('/api/friends/challenges/')) {
      server.challenges = server.challenges.filter((row) => (row as { id: string }).id !== parts.at(-2));
      return {};
    }
    server.friendships = server.friendships.filter((row) => (row as { id: string }).id !== parts.at(-1));
    return action === 'accept' ? { friendship: { ...friendRequest, status: 'accepted' } } : {};
  };
  const connection = {
    origin: 'https://example.com',
    userId: me,
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      if (path === server.down) throw new ApiError(500);
      if (path === '/api/friends') return { friendships: server.friendships };
      if (path === '/api/friends/challenges') return { challenges: server.challenges, asOf: 'x' };
      if (path === '/api/trainer/relationships') return { asTrainer: [], asTrainee: server.trainers };
      if (path === '/api/friends/feed') return { users: {}, events: [] };
      return { entries: [] };
    },
    post: (path: string, body: unknown) => write('POST', path, body),
    patch: (path: string, body: unknown) => write('PATCH', path, body),
    delete: (path: string) => write('DELETE', path),
  } as unknown as AccountConnection;
  return new WorkoutResources(storage, connection);
}

function Host({ open = true }: { open?: boolean }) {
  const waiting = useWaiting(open);
  return dom.h(
    'div',
    null,
    dom.h('p', { id: 'tab' }, friendsTab(waiting.items.length, 0).label),
    dom.h('button', { onClick: () => waiting.pull() }, 'pull'),
    dom.h(WaitingCard, { items: waiting.items, resources: waiting.resources, incomplete: !!waiting.error }),
  );
}
const doc = () => (globalThis as unknown as { document: Document }).document;
const settle = () => dom.act(async () => dom.wait(20));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(Host, null)));
  await settle();
};
const text = () => doc().body.textContent!;
const tab = () => doc().getElementById('tab')!.textContent;
const press = async (label: string) => {
  const found = [...doc().querySelectorAll('button')].filter((b) => !b.closest('[hidden]')).find((b) => (b.getAttribute('aria-label') ?? b.textContent) === label);
  assert.ok(found, `a button "${label}"`);
  await dom.act(async () => found.click());
  await settle();
};
const lines = { trainer: 'Wants to be your trainer', challenge: 'Invited you to a 7-day sessions challenge', friend: 'Sent you a friend request' };

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  Object.assign(server, { trainers: [], challenges: [], friendships: [], sent: [], refuse: null, down: null });
  control.resources = connect();
  control.dismissed.length = 0;
});
after(async () => dom.act(async () => dom.root.render(null)));

test('with nothing waiting there is no card and no count', async () => {
  server.friendships = [samFriend];
  server.challenges = [{ ...invite, myState: 'accepted' }, { ...invite, id: id(21), finished: true }];
  await render();
  assert.doesNotMatch(text(), /Waiting for you/);
  assert.equal(tab(), 'Friends');
});

test('two requests from the same person are two rows, each with their photo, and the tab counts the rows', async () => {
  server.friendships = [samFriend, friendRequest];
  server.trainers = [trainer];
  server.challenges = [invite];
  await render();
  assert.match(text(), /Waiting for you/);
  for (const line of Object.values(lines)) assert.ok(text().includes(line), line);
  assert.equal(doc().querySelectorAll('[data-uri="https://example.com/sam.png"]').length, 1);
  assert.equal(doc().querySelectorAll('[data-avatar="Sam Test"]').length, 2);
  assert.equal(tab(), 'Friends (3)');
});

test('accepting a trainer shows what agreeing means first, then sends the accept', async () => {
  server.trainers = [trainer];
  await render();
  await press(`Accept Sam Test: ${lines.trainer}`);
  assert.deepEqual(server.sent, [], 'one tap agrees to nothing');
  assert.match(text(), /will be able to send you programs.*switch it on.*end it at any time/);
  assert.match(text(), /sees your name and picture/);
  assert.match(text(), /set schemes are added to yours/);
  assert.ok(text().includes(`More, Trials, ${trialName('training-others')}`), 'where to end it');
  await press('Accept');
  assert.deepEqual(server.sent, [`PATCH /api/trainer/relationships/${trainer.id} accept`]);
  assert.doesNotMatch(text(), /Waiting for you/);
});

test('a declined trainer request asks first, as in the Trial, and goes', async () => {
  server.trainers = [trainer];
  await render();
  await press(`Decline Sam Test: ${lines.trainer}`);
  assert.deepEqual(server.sent, []);
  await press('Decline');
  assert.deepEqual(server.sent, [`PATCH /api/trainer/relationships/${trainer.id} revoke`]);
  assert.equal(tab(), 'Friends');
});

test('accepting a team week opens the Trial’s invite, with the note on what the others see', async () => {
  server.challenges = [{ ...invite, mode: 'team', target: 12 }];
  await render();
  await press('Accept Sam Test: Invited you to a 7-day sessions team week');
  assert.deepEqual(server.sent, []);
  assert.match(text(), /Everyone in the week sees the team total/);
  await press('Accept');
  assert.deepEqual(server.sent, [`POST /api/friends/challenges/${invite.id}/accept`]);
  assert.doesNotMatch(text(), /Waiting for you/);
  assert.ok(text().includes(`scoreboard and Leave are under More, Trials, ${trialName('friends-challenges')}`), 'where it went');
});

test('a declined challenge asks first and goes', async () => {
  server.challenges = [invite];
  await render();
  await press(`Decline Sam Test: ${lines.challenge}`);
  await press('Decline');
  assert.deepEqual(server.sent, [`POST /api/friends/challenges/${invite.id}/decline`]);
  assert.doesNotMatch(text(), /Waiting for you/);
});

test('a friend request is answered in one tap, as in Manage Friends', async () => {
  server.friendships = [friendRequest];
  await render();
  await press(`Accept Alex Test: ${lines.friend}`);
  assert.deepEqual(server.sent, [`PATCH /api/friends/${friendRequest.id} accept`]);
  server.friendships = [friendRequest];
  control.resources = connect();
  await render();
  await press(`Decline Alex Test: ${lines.friend}`);
  assert.equal(server.sent[1], `PATCH /api/friends/${friendRequest.id} decline`);
});

test('answering a friend request leaves the other things waiting on the card', async () => {
  server.friendships = [friendRequest, samFriend];
  server.trainers = [trainer];
  server.challenges = [invite];
  await render();
  await press(`Decline Alex Test: ${lines.friend}`);
  assert.ok(text().includes(lines.challenge), 'the invite the server still holds');
  assert.equal(tab(), 'Friends (2)');
});

test('a list that could not be read is said, not passed off as short, and a pull reads it again', async () => {
  server.trainers = [trainer];
  server.challenges = [invite];
  server.down = '/api/friends/challenges';
  await render();
  assert.match(text(), /Couldn’t check everything/);
  server.down = null;
  await press('pull');
  assert.doesNotMatch(text(), /Couldn’t check everything/);
  assert.ok(text().includes(lines.challenge));
});

test('opening Friends reads a stale list again', async () => {
  await dom.act(async () => dom.root.render(dom.h(Host, { open: false })));
  await settle();
  server.trainers = [trainer];
  control.resources!.invalidate(['/api/trainer/relationships']);
  await settle();
  assert.equal(tab(), 'Friends');
  await dom.act(async () => dom.root.render(dom.h(Host, { open: true })));
  await settle();
  assert.equal(tab(), 'Friends (1)');
});

test('a closing sheet keeps its content, and a decline sheet goes before the sheet it is in', async () => {
  server.challenges = [invite];
  await render();
  await press(`Accept Sam Test: ${lines.challenge}`);
  await press('Decline');
  const visible = () => [...doc().querySelectorAll('[data-sheet]:not([hidden])')].map((el) => el.getAttribute('data-sheet'));
  assert.deepEqual(visible(), ['Challenge invite', 'Decline challenge']);
  // The second Decline is the one in the decline sheet.
  const yes = [...doc().querySelectorAll('[data-sheet="Decline challenge"] button')].find((b) => b.textContent === 'Decline') as HTMLButtonElement;
  await dom.act(async () => yes.click());
  await settle();
  assert.deepEqual(visible(), []);
  assert.deepEqual(control.dismissed, ['Decline challenge', 'Challenge invite']);
  assert.ok(doc().querySelector('[data-sheet="Challenge invite"]')!.textContent!.includes('Accept'), 'not emptied');
});

test('two invites from one person say what each one counts', async () => {
  server.challenges = [invite, { ...invite, id: id(22), metric: 'volume' }];
  await render();
  assert.match(text(), /7-day sessions challenge/);
  assert.match(text(), /7-day volume challenge/);
});

test('a request taken back while the card is open goes, and says why', async () => {
  server.trainers = [trainer];
  await render();
  await press(`Accept Sam Test: ${lines.trainer}`);
  server.trainers = [];
  server.refuse = new ApiError(404);
  await press('Accept');
  assert.doesNotMatch(text(), /Wants to be your trainer/);
  assert.match(doc().querySelector('[role="alert"]')!.textContent!, /isn’t there any more.*Nothing was changed/);
});

test('one number: the card’s rows while anything waits, else the new cheers, and TalkBack names both', () => {
  assert.deepEqual(friendsTab(0, 0), { label: 'Friends', spoken: 'Friends' });
  assert.deepEqual(friendsTab(0, 3), { label: 'Friends (3)', spoken: 'Friends, 3 new reactions' });
  assert.deepEqual(friendsTab(2, 3), { label: 'Friends (2)', spoken: 'Friends, 2 waiting for you, 3 new reactions' });
  assert.deepEqual(friendsTab(1, 0), { label: 'Friends (1)', spoken: 'Friends, 1 waiting for you' });
});

test('More gives the Friends view a pull to refresh and counts those reads in its error indicator', async () => {
  const { readFileSync } = await import('node:fs');
  const more = readFileSync(new URL('../src/features/settings/screens/MoreScreen.tsx', import.meta.url), 'utf8');
  assert.match(more, /useWaiting\(tab === 'friends'\)/);
  assert.match(more, /onRefresh=\{tab === 'friends' \? waiting\.pull : undefined\}/);
  assert.match(more, /error=\{[^}]*\?\? waitingError\}/);
});
