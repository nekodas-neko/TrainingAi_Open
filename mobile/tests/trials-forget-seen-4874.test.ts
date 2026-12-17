import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SINCE_KEY, forgetSeen } from '../src/features/trials/data/since-you-looked.ts';
import { damagedKey } from '../src/features/trials/data/damaged.ts';

// #4874 item 12: switching Since you last looked off must never delete a stamp whose shape it does not recognise.
function phone(initial: Record<string, string>) {
  const disk = new Map(Object.entries(initial));
  return {
    disk,
    storage: {
      get: async (k: string) => disk.get(k) ?? null,
      set: async (k: string, v: string) => void disk.set(k, v),
      remove: async (k: string) => void disk.delete(k),
    } as never,
  };
}
const AT = '2026-12-16T01:00:00.000Z';

test('a stamp of an unrecognised shape is kept as it is', async () => {
  for (const raw of ['{"cursor":"abc","seen":["pr:1"]}', '[1,2,3]', '"just text"', '7', 'null', `{"at":5}`, `{"at":"${AT}","seen":[1,2]}`, `{"at":null,"extra":true}`]) {
    const p = phone({ [SINCE_KEY]: raw });
    await forgetSeen(p.storage);
    assert.equal(p.disk.get(SINCE_KEY), raw, `kept: ${raw}`);
  }
});

test('a stamp that is not JSON is still left as it is, and its damaged copy still goes', async () => {
  const p = phone({ [SINCE_KEY]: '{not json', [damagedKey(SINCE_KEY)]: '[]' });
  await forgetSeen(p.storage);
  assert.equal(p.disk.get(SINCE_KEY), '{not json');
  assert.equal(p.disk.has(damagedKey(SINCE_KEY)), false);
});

test('a stamp of the app\'s own shape is forgotten as before', async () => {
  const none = phone({ [SINCE_KEY]: JSON.stringify({ at: null, seen: ['pr:1'] }), [damagedKey(SINCE_KEY)]: '[]' });
  await forgetSeen(none.storage);
  assert.equal(none.disk.has(SINCE_KEY), false, 'nothing worth keeping goes');
  assert.equal(none.disk.has(damagedKey(SINCE_KEY)), false);
  const kept = phone({ [SINCE_KEY]: JSON.stringify({ at: AT, seen: ['pr:1'] }) });
  await forgetSeen(kept.storage);
  assert.deepEqual(JSON.parse(kept.disk.get(SINCE_KEY)!), { at: AT, seen: null }, 'the server time stays, the ids go');
});
