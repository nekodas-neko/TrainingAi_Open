import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteAccountWipe } from '../src/core/account-caches.ts';
import { coachStore, PREFIX } from './fixtures/coach-store.ts';

// #4964: Coach's unsent text waits 350 ms before it is saved; a wipe inside that wait drops it.
const wait = () => new Promise((resolve) => setTimeout(resolve, 500));
const inputWrites = (f: ReturnType<typeof coachStore>) => f.writes.filter((w) => w.key === `${PREFIX}:input`);

test('unsent Coach text waiting when the account is wiped is not saved', async () => {
  const f = coachStore();
  const chat = f.open();
  await chat.initialize();
  chat.input('made-up question');
  noteAccountWipe();
  await wait();
  assert.deepEqual(inputWrites(f), []);
  chat.input('typed after the wipe');
  await wait();
  assert.equal(inputWrites(f).length, 1);
  assert.match(inputWrites(f)[0].value, /typed after the wipe/);
  chat.dispose();
});
