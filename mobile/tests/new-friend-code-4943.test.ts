import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control } from './fixtures/new-code-stubs-4996.ts';

// #4943: replacing your friend code from Manage Friends. Made-up codes.
const stubs = here('./new-code-stubs-4996.ts');
const file = here('../../src/features/social/components/YourCode.tsx');
const dom = await loadDom([
  { from: file, to: stubs, specifiers: ['../../../shared/ui', '../../workouts/data/WorkoutDataProvider', './FriendCode'] },
]);
const { YourCode } = await import('../src/features/social/components/YourCode.tsx');

const OLD = 'TAI-AAAA2222';
const NEW = 'TAI-BBBB3333';
const server = { code: OLD, fail: null as unknown, readsFail: false, sent: [] as string[], loseAnswer: false };
const doc = () => (globalThis as unknown as { document: Document }).document;
const shown = () => doc().getElementById('code')!.textContent;
const alert = () => doc().querySelector('[role="alert"]')?.textContent ?? null;
const settle = () => dom.act(async () => dom.wait(30));
const press = async (selector: string | RegExp) => {
  const found = [...doc().querySelectorAll('button')].find((b) =>
    typeof selector === 'string' ? b.textContent === selector : selector.test(b.textContent!),
  )!;
  await dom.act(async () => found.click());
  await settle();
};
const confirm = async () => {
  await dom.act(async () => (doc().querySelector('[data-yes]') as HTMLButtonElement).click());
  await settle();
};

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  Object.assign(server, { code: OLD, fail: null, readsFail: false, sent: [], loseAnswer: false });
  const values = new Map<string, string>();
  control.resources = new WorkoutResources(
    { get: async (k) => values.get(k) ?? null, set: async (k, v) => void values.set(k, v), remove: async (k) => void values.delete(k) },
    {
      origin: 'https://example.com',
      userId: 'u1',
      timezone: 'Australia/Brisbane',
      get: async () => {
        if (server.readsFail) throw new TypeError('Network request failed');
        return { user: { friendCode: server.code } };
      },
      post: async (path: string) => {
        if (server.fail) throw server.fail;
        server.sent.push(path);
        server.code = NEW;
        if (server.loseAnswer) throw new TypeError('Network request failed');
        return { friendCode: NEW };
      },
    } as unknown as AccountConnection,
  );
  await dom.act(async () => dom.root.render(dom.h(YourCode, null)));
  await settle();
});
after(async () => dom.act(async () => dom.root.render(null)));

test('it asks first, naming the code that will stop working, and Keep this one sends nothing', async () => {
  assert.equal(shown(), OLD);
  await press('Make a new code');
  assert.ok(doc().body.textContent!.includes(`Your code now, ${OLD}, stops working straight away. Friends you already have stay.`));
  await press('Keep this one');
  assert.deepEqual(server.sent, []);
  assert.equal(shown(), OLD);
});

test('confirming replaces the code, and the profile’s own copy shows it', async () => {
  await press('Make a new code');
  await confirm();
  assert.deepEqual(server.sent, ['/api/user/friend-code']);
  assert.equal(shown(), NEW);
  assert.equal(alert(), null);
});

test('offline it says so and keeps the old code', async () => {
  server.fail = new TypeError('Network request failed');
  await press('Make a new code');
  await confirm();
  assert.match(alert()!, /Check your connection/);
  assert.equal(shown(), OLD);
});

test('an answer lost after the server made the code is a success, not “old code stays”', async () => {
  server.loseAnswer = true;
  await press('Make a new code');
  await confirm();
  assert.equal(shown(), NEW);
  assert.equal(alert(), null);
});

test('at the daily limit it says so and keeps the old code', async () => {
  server.fail = new ApiError(429);
  await press('Make a new code');
  await confirm();
  assert.match(alert()!, /tomorrow.*hasn’t changed/);
  assert.equal(shown(), OLD);
});

test('a new code whose read-back fails is still shown, never the dead one', async () => {
  server.readsFail = true;
  await press('Make a new code');
  await confirm();
  assert.equal(shown(), NEW);
});
