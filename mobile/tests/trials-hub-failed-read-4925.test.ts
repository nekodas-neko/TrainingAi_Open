import assert from 'node:assert/strict';
import { test } from 'node:test';
import { button, group, leave, newPhone, press, showHub, subtitle } from './fixtures/trials-hub-screen-4925.ts';
import { TRIAL_IDS, trialById } from '../src/features/trials/registry.ts';
import { HUB_KEY } from '../src/features/trials/data/hub-memory.ts';
import { clearAccountCaches } from '../src/core/account-caches.ts';

// #4925: a hub read that fails must not cost the record of what has been seen.
const { world } = await import('./fixtures/trials-hub-stubs-4925.ts');
const added = trialById('race-times')!;

/** Makes the next `failures` reads of the hub's memory reject. */
function failHubReads(failures: number) {
  const storage = world.storage as { account: (origin: string, userId: string) => any };
  let left = failures;
  world.storage = {
    account: (origin: string, userId: string) => {
      const scoped = storage.account(origin, userId);
      return new Proxy(scoped, {
        get: (target, name) => {
          if (name === 'get') return (key: string) => (key === HUB_KEY && left-- > 0 ? Promise.reject(new Error('made up')) : target.get(key));
          const value = Reflect.get(target, name);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    },
  };
}

for (const [when, failures] of [
  ['only the first read fails', 1],
  ['the read before the save fails too', 2],
] as const) {
  test(`after a failed read and a tap on a group, a later Trial is still new: ${when}`, async () => {
    const storage = await newPhone();
    const seen = TRIAL_IDS.filter((id) => id !== added.id);
    await storage.set(HUB_KEY, JSON.stringify({ open: [], seen }));
    failHubReads(failures);
    await showHub();
    await press(group('Food'));
    await leave();
    assert.deepEqual(JSON.parse((await storage.get(HUB_KEY))!).seen, seen);
    // The next run of the app.
    clearAccountCaches();
    await showHub();
    assert.match(subtitle(), / · 1 new$/);
    if (!button(`${added.name}, new. ${added.sentence}`)) await press(group('Running and cardio'));
    assert.ok(button(`${added.name}, new. ${added.sentence}`));
    await leave();
  });
}
