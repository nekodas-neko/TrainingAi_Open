import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { connectivity } from '../src/core/sync/Connectivity.ts';
import { ApiError, createApiClient } from '../src/features/account/api/client.ts';
import type { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { ALEX, ME, SAM, connect, friendship, link, program, received, reset, server } from './fixtures/send-program-server-4877.ts';
import { control, kept } from './fixtures/send-program-stubs-4877.ts';

// #4877: a person sends a program to a friend. The screens are the app's own, over its own data layer.
const stubs = here('./send-program-stubs-4877.ts');
const src = (path: string) => here(`../../src/features/${path}`);
const UI = '../../../shared/ui';
const THEME = '../../../shared/theme/ThemeProvider';
const dom = await loadDom([
  { from: src('workouts/data/WorkoutDataProvider.tsx'), to: stubs, specifiers: ['../../account/AccountProvider', '../../../core/storage/StorageProvider', '../WorkoutProvider', 'expo-crypto', '../../../core/sync/resume'] },
  { from: src('social/screens/FriendProfileScreen.tsx'), to: stubs, specifiers: [UI, THEME, '../../trials/data/useTrials', '../data/useFriendMeals', '../components/FriendWeekCard'] },
  { from: src('social/components/ProgramLinkRows.tsx'), to: stubs, specifiers: [UI] },
  { from: src('social/screens/FriendSendProgramScreen.tsx'), to: stubs, specifiers: [UI, THEME] },
  { from: src('programs/send/SendParts.tsx'), to: stubs, specifiers: [UI, THEME] },
  { from: src('trials/data/useSentRecorder.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider', './useTrials'] },
  { from: src('social/components/WaitingCard.tsx'), to: stubs, specifiers: [UI, THEME, '../../trials/components/ChallengeCards'] },
  {
    from: src('programs/ProgramsScreen.tsx'),
    to: stubs,
    specifiers: ['../../shared/ui', '../../shared/ui/undo/UndoProvider', '../workouts/components/WorkoutLayout', '../workouts/components/ResourceStatus', '../workouts/components/TrainingSyncNotice', '../workouts/WorkoutProvider', './WorkoutReviewSheet', './ProgramEditor', './StyleEditor', './PhaseEditor'],
  },
  { from: src('programs/ProgramCard.tsx'), to: stubs, specifiers: ['../../shared/ui', '../../shared/theme/ThemeProvider'] },
]);
const { WorkoutResourcesProvider } = await import('../src/features/workouts/data/WorkoutDataProvider.tsx');
const { FriendProfileScreen } = await import('../src/features/social/screens/FriendProfileScreen.tsx');
const { FriendSendProgramScreen } = await import('../src/features/social/screens/FriendSendProgramScreen.tsx');
const { WaitingCard } = await import('../src/features/social/components/WaitingCard.tsx');
const { useWaiting } = await import('../src/features/social/data/useWaiting.ts');
const { ProgramsScreen } = await import('../src/features/programs/ProgramsScreen.tsx');
const { SocialActions } = await import('../src/features/social/data/SocialActions.ts');
const { linkRefusalText, ProgramLinkActions, SENDS_KEPT } = await import('../src/features/social/data/ProgramLinkActions.ts');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(40));
const buttons = () => [...doc().querySelectorAll('button')];
const named = (label: string | RegExp) =>
  buttons().find((b) => {
    const name = b.getAttribute('aria-label') ?? b.textContent ?? '';
    return typeof label === 'string' ? name === label : label.test(name);
  });
const press = async (label: string | RegExp) => {
  const found = named(label);
  assert.ok(found, `a button ${label} in: ${text()}`);
  await dom.act(async () => found.click());
  await settle();
};
/** Two taps before anything is drawn again. */
const pressTwice = async (label: string | RegExp) => {
  const found = named(label);
  assert.ok(found, `a button ${label} in: ${text()}`);
  await dom.act(async () => {
    found.click();
    found.click();
  });
  await settle();
};

let resources: WorkoutResources;
let opened = 0;
let visit = 0;
// One provider for each account, as in the app: leaving a screen keeps what was read.
const keys = new WeakMap<WorkoutResources, number>();
const provide = async (element: unknown) => {
  if (!keys.has(resources)) keys.set(resources, (visit += 1));
  await dom.act(async () => dom.root.render(dom.h(WorkoutResourcesProvider as any, { resources, key: keys.get(resources) }, element)));
  await settle();
};
const leave = () => (resources ? provide(null) : Promise.resolve());
const show = async (element: unknown) => {
  await leave();
  await provide(element);
};
const profile = (friendId = SAM) => show(dom.h(FriendProfileScreen as any, { userId: friendId, onBack: () => {}, openMeals: () => {}, openCompare: () => {}, openSend: () => (opened += 1) }));
const sendScreen = (friendId = SAM) => show(dom.h(FriendSendProgramScreen as any, { friendId, onBack: () => {}, openPrograms: () => {} }));
const programs = () => show(dom.h(ProgramsScreen as any, { onBack: () => {}, openBuilder: () => {}, openInjuries: () => {} }));
function Friends() {
  const waiting = useWaiting(true);
  return dom.h(WaitingCard as any, { items: waiting.items, resources: waiting.resources, incomplete: !!waiting.error }) as any;
}
const waiting = () => show(dom.h(Friends, null));
const writes = () => server.calls.filter((call) => !call.includes('/api/sync'));
const offline = () => connectivity.failed(new TypeError('Network request failed'));

beforeEach(async () => {
  await leave();
  reset();
  connectivity.reached();
  control.undo.length = 0;
  control.reader = null;
  kept.clear();
  opened = 0;
  resources = connect();
});
after(() => dom.act(async () => dom.root.render(null)));

const ASK_ROW = 'Send a program to Sam. Sam is asked the first time';
const SEND_ROW = 'Send a program to Sam. It arrives switched off';

test('a server that does not know these links shows nothing of the feature, and no error', async () => {
  await profile();
  assert.ok(named(ASK_ROW), 'the row is there with a server that does');
  await leave();
  server.old = true;
  server.links = [link(ALEX, ME, 'pending', 1)];
  server.programs = [program(1, 'Block A')];
  resources = connect();
  await profile();
  assert.match(text(), /Sam.*Trophy case/);
  assert.doesNotMatch(text(), /program|\(skeleton\)/i);
  assert.ok(!doc().querySelector('[role=alert]'));
  await waiting();
  assert.equal(text(), '');
  await programs();
  assert.match(text(), /Block A/);
  assert.doesNotMatch(text(), /From /);
  await sendScreen();
  assert.ok(!named(/^Send Block A/));
  assert.deepEqual(writes(), []);
});

test('the first time asks first, once, and says it is waiting', async () => {
  await profile();
  assert.match(text(), /Send a programSam is asked the first time/);
  await press(ASK_ROW);
  assert.doesNotMatch(doc().querySelector('[data-sheet]')!.textContent!, /^Programs/);
  assert.match(text(), /Ask Sam first\?Sam has to say yes once before you can send programs\. After that you just pick one and send it\.Ask SamNot now/);
  await press('Not now');
  assert.deepEqual(writes(), []);
  await press(ASK_ROW);
  await pressTwice('Ask Sam');
  assert.deepEqual(writes(), ['POST /api/trainer/program-links']);
  assert.match(text(), /Asked\. Waiting for Sam to say yes\./);
  assert.equal(named(/^Send a program to Sam/)!.disabled, true, 'it does not ask twice');
  assert.doesNotMatch(text(), /trainer/i);
});

test('asking straight after it ended says it cannot be asked yet', async () => {
  server.cooling = true;
  await profile();
  await press(ASK_ROW);
  await press('Ask Sam');
  assert.match(text(), /Sam can’t be asked again just yet\. Try again in a couple of weeks\./);
  assert.ok(named(ASK_ROW), 'the row is as it was');
});

test('once accepted the row opens the send, and the sender can end it', async () => {
  server.links = [link(ME, SAM, 'accepted', 1)];
  await profile();
  await press(SEND_ROW);
  assert.equal(opened, 1);
  await press('Stop sending programs to Sam');
  assert.match(text(), /No more programs go to Sam; the ones Sam already received stay\./);
  await press('Keep it');
  assert.deepEqual(writes(), []);
  await press('Stop sending programs to Sam');
  await press('Stop sending');
  assert.deepEqual(writes(), [`PATCH /api/trainer/relationships/${link(ME, SAM, 'accepted', 1).id}?include=programs revoke`]);
  assert.ok(named(ASK_ROW));
  assert.ok(!named('Stop sending programs to Sam'));
});

test('someone who accepted can stop it on the sender’s profile', async () => {
  server.links = [link(ALEX, ME, 'accepted', 2)];
  await profile(ALEX);
  await press('Alex can send you programs. Stop programs from Alex');
  assert.match(text(), /No more programs come from Alex; the ones you already received stay\./);
  await press('Stop programs');
  assert.deepEqual(writes(), [`PATCH /api/trainer/relationships/${link(ALEX, ME, 'accepted', 2).id}?include=programs revoke`]);
  assert.doesNotMatch(text(), /can send you programs/);
});

test('the request waits in Waiting for you, and accepting reads the approved words first', async () => {
  server.links = [link(ALEX, ME, 'pending', 3)];
  await waiting();
  assert.match(text(), /Waiting for youAlexWants to send you programsDeclineAccept/);
  await press('Accept Alex: Wants to send you programs');
  assert.match(
    text(),
    /Accept programs from Alex\?Each one arrives switched off, and it’s yours to use, change or delete\. Alex sees no more of your training than now\. You can stop this any time on Alex’s profile\.AcceptNot now/,
  );
  assert.doesNotMatch(text(), /trainer/i);
  await press('Not now');
  assert.deepEqual(writes(), []);
  await press('Accept Alex: Wants to send you programs');
  await press('Accept');
  assert.deepEqual(writes(), [`PATCH /api/trainer/relationships/${link(ALEX, ME, 'pending', 3).id}?include=programs accept`]);
  assert.doesNotMatch(text(), /Waiting for you/);
});

test('declining asks, then sends one revoke; a request taken back says so', async () => {
  server.links = [link(ALEX, ME, 'pending', 3)];
  await waiting();
  await press('Decline Alex: Wants to send you programs');
  assert.match(text(), /Decline programs from Alex\?/);
  await press('Decline');
  assert.equal(server.links.length, 0);
  assert.doesNotMatch(text(), /Waiting for you/);

  server.links = [link(ALEX, ME, 'pending', 4)];
  resources = connect();
  await waiting();
  server.links = [];
  await press('Accept Alex: Wants to send you programs');
  await press('Accept');
  assert.match(text(), /That request isn’t there any more\. It may have been taken back\. Nothing was changed\./);
  assert.ok(!named('Accept Alex: Wants to send you programs'));
});

const own = () => {
  server.links = [link(ME, SAM, 'accepted', 1)];
  server.programs = [program(1, 'Upper Lower'), program(2, 'From a friend plan'), program(3, 'Coach plan')];
  server.fromFriends = [received(program(2, '').id, 'From a friend plan', ALEX)];
  server.fromTrainers = [{ assignmentId: 't', programId: program(3, '').id, name: 'Coach plan', isActive: false, assignedAt: '2026-12-01T00:00:00Z', trainer: { id: null, displayName: null, name: null, avatar: null } }];
};

test('pick, review and send: only your own programs, one copy, and it says it arrives switched off', async () => {
  own();
  await sendScreen();
  assert.ok(named('Choose Upper Lower'));
  assert.ok(!named('Choose From a friend plan'), 'a friend’s program is not offered');
  assert.ok(!named('Choose Coach plan'));
  await press('Choose Upper Lower');
  assert.match(text(), /The program arrives switched off\./);
  assert.match(text(), /What is sent1 session and 1 exercise/);
  await pressTwice('Send Upper Lower to Sam');
  assert.equal(server.sent.length, 1);
  assert.equal(server.sent[0]!.friendId, SAM);
  assert.equal(server.sent[0]!.body.program.name, 'Upper Lower');
  assert.match(text(), /Sent to Sam\. It arrives switched off\./);
  assert.ok(!named('Send Upper Lower to Sam'));
});

test('a send whose answer was lost is not repeated, even after leaving, without a second yes', async () => {
  own();
  server.lose = true;
  await sendScreen();
  await press('Choose Upper Lower');
  await press('Send Upper Lower to Sam');
  assert.match(text(), /No answer came back, so it may have arrived\. Check with Sam before sending it again\./);
  await sendScreen();
  await press('Choose Upper Lower');
  assert.match(text(), /it may have arrived/);
  assert.ok(!named('Send Upper Lower to Sam'));
  await press('Send Upper Lower to Sam again');
  assert.match(text(), /If the first one arrived, Sam gets a second copy\./);
  assert.equal(server.sent.length, 1);
  await press('Send again to Sam');
  assert.equal(server.sent.length, 2);
  assert.match(text(), /Sent to Sam/);
});

test('a restart does not forget a send that may have arrived', async () => {
  own();
  const disk = new Map<string, string>();
  resources = connect(ME, disk);
  server.lose = true;
  await sendScreen();
  await press('Choose Upper Lower');
  await press('Send Upper Lower to Sam');
  await leave();
  resources = connect(ME, disk);
  await sendScreen();
  await press('Choose Upper Lower');
  assert.match(text(), /it may have arrived/);
  assert.ok(!named('Send Upper Lower to Sam'));
  assert.equal(server.sent.length, 1);
});

const BODY = { program: { name: 'Upper Lower', sessions: [{ name: 'Day A', position: 0, exercises: [{ exerciseName: 'Squat', position: 0 }] }] } } as never;

test('a restart does not forget a confirmed send', async () => {
  own();
  const disk = new Map<string, string>();
  resources = connect(ME, disk);
  await sendScreen();
  await press('Choose Upper Lower');
  await press('Send Upper Lower to Sam');
  await leave();
  resources = connect(ME, disk);
  await sendScreen();
  await press('Choose Upper Lower');
  assert.match(text(), /Sent to Sam\. It arrives switched off\./);
  assert.ok(!named('Send Upper Lower to Sam'));
  await dom.act(async () => void (await new ProgramLinkActions(resources).send(SAM, 'Sam', program(1, '').id, BODY)));
  assert.equal(server.sent.length, 1);
  await press('Send Upper Lower to Sam again');
  assert.match(text(), /Send it again\?Sam gets a second copy\./);
  assert.doesNotMatch(text(), /If the first one/);
});

test('only the newest sends are kept', async () => {
  own();
  const disk = new Map<string, string>();
  resources = connect(ME, disk);
  await resources.saveDraft('programs.sends', Array.from({ length: SENDS_KEPT + 20 }, (_, n) => ({ key: `${SAM}\u0000old-${n}`, mark: 'sent' })));
  await dom.act(async () => void (await new ProgramLinkActions(resources).send(SAM, 'Sam', program(1, '').id, BODY)));
  const held = (await resources.draft('programs.sends', (await import('zod')).z.array((await import('zod')).z.object({ key: (await import('zod')).z.string() }))))!;
  assert.equal(held.length, SENDS_KEPT);
  assert.equal(held.at(-1)!.key, `${SAM}\u0000${program(1, '').id}`);
});

test('a program sent before it uploaded stays marked under its new id', async () => {
  own();
  const uploaded = new Map<string, string>();
  const actions = new ProgramLinkActions(resources, () => false, (id) => uploaded.get(id) ?? id);
  await dom.act(async () => void (await actions.send(SAM, 'Sam', 'local-1', BODY)));
  uploaded.set('local-1', program(1, '').id);
  assert.equal(actions.mark(SAM, program(1, '').id), 'sent');
  await dom.act(async () => void (await actions.send(SAM, 'Sam', program(1, '').id, BODY)));
  assert.equal(server.sent.length, 1);
});

test('a send to someone you train is kept in what you sent', async () => {
  own();
  server.links = [];
  const relationship = '50000000-0000-4000-8000-000000000001';
  server.trainers = [{ id: relationship, trainerId: ME, traineeId: SAM, status: 'accepted' }];
  control.reader = { origin: 'https://example.com', userId: ME };
  await sendScreen();
  await press('Choose Upper Lower');
  await press('Send Upper Lower to Sam');
  await settle();
  const record = JSON.parse(kept.get('trials.sent-record.v1') ?? '{}');
  assert.equal(record[relationship]?.[0].body.program.name, 'Upper Lower');
});

test('a send to a friend you do not train is not kept there', async () => {
  own();
  control.reader = { origin: 'https://example.com', userId: ME };
  await sendScreen();
  await press('Choose Upper Lower');
  await press('Send Upper Lower to Sam');
  await settle();
  assert.equal(kept.size, 0);
});

test('the two caps each say what lifts them', async () => {
  const trainer = linkRefusalText(new ApiError(409, undefined, undefined, undefined, false, 'This person already has 10 of your programs. Ask them to delete one first.'), 'send', 'Sam');
  assert.equal(trainer, 'Sam can’t hold any more of your programs. Ask Sam to delete one, then send it. Nothing was sent.');
  const friend = linkRefusalText(new ApiError(409, undefined, undefined, undefined, false, 'You have sent this friend 10 programs in the last 30 days. Try again later.'), 'send', 'Sam');
  assert.match(friend, /for now\. Try again later/);
});

test('what was remembered about a send goes with the friendship', async () => {
  own();
  const disk = new Map<string, string>();
  resources = connect(ME, disk);
  server.lose = true;
  await sendScreen();
  await press('Choose Upper Lower');
  await press('Send Upper Lower to Sam');
  resources.flushWrites();
  assert.ok([...disk.values()].join().includes(SAM + '\\u0000'));
  await new ProgramLinkActions(resources).forgetSends(SAM);
  resources.flushWrites();
  assert.ok(![...disk.values()].join().includes(SAM + '\\u0000'));
});

test('a program that arrived since the list was saved is checked for again before anything goes', async () => {
  own();
  await sendScreen();
  await press('Choose Upper Lower');
  // It turns out to have been sent to this account.
  server.fromFriends = [...server.fromFriends, received(program(1, '').id, 'Upper Lower', ALEX)];
  await dom.act(async () => {
    await assert.rejects(new ProgramLinkActions(resources).send(SAM, 'Sam', program(1, '').id, { program: { name: 'Upper Lower', sessions: [{ name: 'Day A', position: 0, exercises: [{ exerciseName: 'Squat', position: 0 }] }] } } as never), /was sent to you/);
  });
  assert.equal(server.sent.length, 0);
});

test('a received list that cannot be read again offers nothing from the saved one', async () => {
  own();
  await sendScreen();
  assert.ok(named('Choose Upper Lower'));
  await leave();
  server.down = '/api/trainer/assigned-to-me';
  resources.invalidate(['/api/trainer/assigned-to-me']);
  await sendScreen();
  assert.match(text(), /Couldn’t load your programs/);
  assert.ok(!named('Choose Upper Lower'));
});

test('the views keep no name or picture of a trainer or trainee', async () => {
  server.trainers = [{ id: 'r', trainerId: ME, traineeId: SAM, status: 'accepted', otherUser: { displayName: 'Secret Name' } }];
  server.fromTrainers = [{ programId: 'p', trainer: { displayName: 'Secret Coach' } }];
  const disk = new Map<string, string>();
  resources = connect(ME, disk);
  await profile();
  await programs();
  resources.flushWrites();
  const saved = [...disk.values()].join('\n');
  assert.match(saved, /"asTrainer"/);
  assert.doesNotMatch(saved, /Secret/);
});

test('offline, each act says so and nothing is sent later', async () => {
  await profile();
  offline();
  await press(ASK_ROW);
  await press('Ask Sam');
  assert.match(text(), /You’re offline\. Nothing was sent: asking needs a connection\./);

  server.links = [link(ALEX, ME, 'pending', 3)];
  connectivity.reached();
  resources = connect();
  await waiting();
  offline();
  await press('Accept Alex: Wants to send you programs');
  await press('Accept');
  assert.match(text(), /accepting needs a connection/);

  own();
  connectivity.reached();
  resources = connect();
  await sendScreen();
  await press('Choose Upper Lower');
  offline();
  await press('Send Upper Lower to Sam');
  assert.match(text(), /You’re offline\. Nothing was sent: sending needs a connection\./);
  connectivity.reached();
  await settle();
  assert.deepEqual(writes(), []);
});

test('refusals are plain sentences', async () => {
  assert.equal(linkRefusalText(new ApiError(409), 'ask', 'Sam'), 'You can send Sam programs already. Nothing new was asked.');
  assert.equal(linkRefusalText(new ApiError(403), 'ask', 'Sam'), 'Sam can’t be asked. Check that you’re still friends. Nothing was sent.');
  assert.match(linkRefusalText(new ApiError(429), 'send', 'Sam'), /Too many tries in a short time/);
  assert.match(linkRefusalText(new ApiError(409), 'send', 'Sam'), /as many programs as you can for now.*Nothing was sent/);
  assert.match(linkRefusalText(new ApiError(404), 'end', 'Sam'), /already ended/);

  own();
  await sendScreen();
  await press('Choose Upper Lower');
  server.refuse = new ApiError(403);
  server.links = [];
  await press('Send Upper Lower to Sam');
  assert.match(text(), /You can’t send Sam programs any more\. Nothing was sent\./);
  assert.ok(!named(/^Send Upper Lower/));
});

test('removing a friend leaves nothing of the permission or their name, on screen or saved', async () => {
  const disk = new Map<string, string>();
  resources = connect(ME, disk);
  server.links = [link(ME, ALEX, 'accepted', 1), link(ALEX, ME, 'pending', 3)];
  server.programs = [program(2, 'Alex plan')];
  server.fromFriends = [received(program(2, '').id, 'Alex plan', ALEX)];
  await waiting();
  await programs();
  assert.match(text(), /From Alex, 24 Dec/);
  const row = friendship(ALEX, 2);
  await dom.act(async () => void (await new SocialActions(resources).change('remove', row.id, row as never)));
  server.silent = true;
  await waiting();
  assert.doesNotMatch(text(), /Alex/);
  await programs();
  assert.match(text(), /From a friend, 24 Dec/);
  resources.flushWrites();
  const saved = [...disk.entries()].filter(([key]) => key.includes('/api/trainer/')).map(([, value]) => value);
  assert.ok(saved.length > 0);
  assert.ok(!saved.some((value) => value.includes('Alex",') || value.includes(`"senderId":"${ALEX}"`) || value.includes(`"receiverId":"${ALEX}"`)), saved.join('\n'));
});

test('another account on the phone sees none of it', async () => {
  server.links = [link(ALEX, ME, 'pending', 3)];
  await waiting();
  assert.match(text(), /Alex/);
  resources = connect(SAM);
  await waiting();
  assert.equal(text(), '');
});

test('a second visit draws what is saved at once, on the profile and in the send', async () => {
  server.links = [link(ME, SAM, 'accepted', 1)];
  const disk = new Map<string, string>();
  resources = connect(ME, disk);
  await profile();
  await sendScreen();
  await leave();
  resources.flushWrites();
  // A new start of the app: only what was saved on the phone, and reads that do not answer.
  server.silent = true;
  resources = connect(ME, disk);
  await profile();
  assert.ok(named(SEND_ROW));
  await sendScreen();
  assert.doesNotMatch(text(), /\(skeleton\)/);
  assert.match(text(), /Pick a program/);
});

test('a received program is an ordinary row in Programs, made active like any other', async () => {
  server.programs = [program(1, 'My own', { isActive: true }), program(2, 'Upper / Lower')];
  server.fromFriends = [received(program(2, '').id, 'Upper / Lower', ALEX)];
  await programs();
  const row = () => doc().querySelector('[data-row="Upper / Lower"]')!;
  assert.match(row().textContent!, /From Alex, 24 Dec · Off/);
  assert.doesNotMatch(doc().querySelector('[data-row="My own"]')!.textContent!, /From /);
  assert.ok(named('Edit Upper / Lower'));
  assert.ok(named('Delete program Upper / Lower'));
  await press('Make Upper / Lower active, from Alex, 24 Dec');
  assert.deepEqual(control.undo, ['Upper / Lower is now active']);
  assert.match(row().textContent!, /From Alex, 24 Dec · Active/);
});

test('a program the saved list does not have yet has the list read again once', async () => {
  server.programs = [program(1, 'My own')];
  await programs();
  await leave();
  server.programs = [program(1, 'My own'), program(2, 'Upper / Lower')];
  server.fromFriends = [received(program(2, '').id, 'Upper / Lower', ALEX)];
  server.reads = [];
  // A minute later the received list is stale and the program list is not.
  resources.invalidate(['/api/trainer/assigned-to-me']);
  await programs();
  await settle();
  assert.match(text(), /Upper \/ Lower.*From Alex/);
  assert.equal(server.reads.filter((path) => path === '/api/workout-templates').length, 1);
});

test('a PATCH carries the query that makes the route know these links', async () => {
  const urls: string[] = [];
  const api = createApiClient('https://example.com', async () => 'token', async (input) => {
    urls.push(String(input));
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  });
  await api.patch('/api/trainer/relationships/abc', { action: 'accept' }, { include: 'programs' });
  assert.deepEqual(urls, ['https://example.com/api/trainer/relationships/abc?include=programs']);
});
