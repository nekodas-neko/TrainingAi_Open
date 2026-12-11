import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4341: a free activity's elapsed line keeps its 500 ms tick and its pause behaviour now that the
// tick lives in its own component.
const file = here('../../src/features/activities/components/ElapsedClock.tsx');
const dom = await loadDom([
  { from: file, to: here('./guided-screen-stubs.ts'), specifiers: ['../../../shared/ui'] },
]);
const { ElapsedClock } = await import(file);
const T0 = Date.UTC(2026, 2, 2, 2, 0, 0);
const text = () =>
  (globalThis as unknown as { document: Document }).document.getElementById('root')!.textContent;
const session = { startMs: T0, endMs: null, pauseStartMs: null as number | null, pausedMs: 0 };
const draw = (value: typeof session) =>
  dom.act(async () => dom.root.render(dom.h(ElapsedClock, { session: value })));
const tick = (ms: number) => dom.act(async () => void mock.timers.tick(ms));

afterEach(async () => {
  mock.timers.reset();
  await dom.act(async () => dom.root.render(null));
});

test('counts whole seconds, refreshed every half second', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: T0 });
  await draw(session);
  assert.equal(text(), '0:00');
  await tick(500);
  assert.equal(text(), '0:00');
  await tick(500);
  assert.equal(text(), '0:01');
  await tick(61_000);
  assert.equal(text(), '1:02');
});

test('stops while paused and resumes on the same elapsed time', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: T0 });
  await draw(session);
  await tick(5000);
  assert.equal(text(), '0:05');
  const paused = { ...session, pauseStartMs: T0 + 5000 };
  await draw(paused);
  await tick(20_000);
  assert.equal(text(), '0:05', 'frozen at the pause');
  await draw({ ...session, pausedMs: 20_000 });
  await tick(2000);
  assert.equal(text(), '0:07');
});
