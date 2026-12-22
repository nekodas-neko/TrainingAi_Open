import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createElement } from 'react';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, phone } from './fixtures/trials-stored-stubs.ts';
import { TRIALS_KEY, clearHeldTrialState } from '../src/features/trials/data/trial-state.ts';
import { damagedKey } from '../src/features/trials/data/damaged.ts';
import { SINCE_KEY } from '../src/features/trials/data/since-you-looked.ts';

// #4854 item 2: switching Since you last looked off forgets which friends' events were seen and keeps the
// server's own time. The real useTrials hook over a phone whose storage is a plain map.
const stubs = here('./trials-guard-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  { from: src('data/useTrials.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider', './trial-resources'] },
]);
const { useTrials } = await import('../src/features/trials/data/useTrials.ts');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');

const settle = () => dom.act(async () => dom.wait(20));
type Probe = { current: any };
function mount(hook: () => unknown, probe: Probe) {
  const Part = () => {
    probe.current = hook();
    return createElement('p', null, 'x');
  };
  return dom.act(async () => dom.root.render(createElement(Part)));
}
const AT = '2026-12-10T09:00:00.000Z';

beforeEach(() => {
  phone.clear();
  control.down = false;
  clearHeldTrialState();
  clearHeldTrialStored();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('switching it off drops the seen ids and keeps the server time', async () => {
  phone.set(TRIALS_KEY, JSON.stringify({ 'since-you-looked': { on: true } }));
  phone.set(SINCE_KEY, JSON.stringify({ at: AT, seen: ['pr:a', 'session:b'] }));
  const probe: Probe = { current: null };
  await mount(() => useTrials(), probe);
  await settle();
  await dom.act(async () => probe.current.change('since-you-looked', { on: false }));
  await settle();
  assert.deepEqual(JSON.parse(phone.get(SINCE_KEY)!), { at: AT, seen: null });
});

test('switching another Trial off leaves the seen ids alone', async () => {
  phone.set(TRIALS_KEY, JSON.stringify({ 'sleep-debt': { on: true }, 'since-you-looked': { on: true } }));
  phone.set(SINCE_KEY, JSON.stringify({ at: AT, seen: ['pr:a'] }));
  const probe: Probe = { current: null };
  await mount(() => useTrials(), probe);
  await settle();
  await dom.act(async () => probe.current.change('sleep-debt', { on: false }));
  await settle();
  assert.deepEqual(JSON.parse(phone.get(SINCE_KEY)!), { at: AT, seen: ['pr:a'] });
});

test('a damaged stamp is not rewritten on switch-off', async () => {
  phone.set(TRIALS_KEY, JSON.stringify({ 'since-you-looked': { on: true } }));
  phone.set(SINCE_KEY, '{"at": ');
  const probe: Probe = { current: null };
  await mount(() => useTrials(), probe);
  await settle();
  await dom.act(async () => probe.current.change('since-you-looked', { on: false }));
  await settle();
  assert.equal(phone.get(SINCE_KEY), '{"at": ');
});

test('the copy held for a repeat visit forgets the seen ids too', async () => {
  const { held, heldStoredKey } = await import('../src/features/trials/data/held-stored.ts');
  phone.set(TRIALS_KEY, JSON.stringify({ 'since-you-looked': { on: true } }));
  phone.set(SINCE_KEY, JSON.stringify({ at: AT, seen: ['pr:a'] }));
  const probe: Probe = { current: null };
  await mount(() => useTrials(), probe);
  await settle();
  const { trialsAccountKey } = await import('../src/features/trials/data/trial-state.ts');
  const own = heldStoredKey(trialsAccountKey('https://example.test', 'user-a'), SINCE_KEY);
  held.set(own, { at: AT, seen: ['pr:a'] });
  await dom.act(async () => probe.current.change('since-you-looked', { on: false }));
  await settle();
  assert.deepEqual(held.get(own), { at: AT, seen: null });
});

const DAMAGED = JSON.stringify([{ raw: '{"at": ', at: AT }]);
async function switchOff() {
  const probe: Probe = { current: null };
  await mount(() => useTrials(), probe);
  await settle();
  await dom.act(async () => probe.current.change('since-you-looked', { on: false }));
  await settle();
}

test('switching it off removes the damaged copy of the stamp and keeps the server time', async () => {
  phone.set(TRIALS_KEY, JSON.stringify({ 'since-you-looked': { on: true } }));
  phone.set(SINCE_KEY, JSON.stringify({ at: AT, seen: ['pr:a'] }));
  phone.set(damagedKey(SINCE_KEY), DAMAGED);
  await switchOff();
  assert.deepEqual(JSON.parse(phone.get(SINCE_KEY)!), { at: AT, seen: null });
  assert.equal(phone.has(damagedKey(SINCE_KEY)), false);
});

test('a stamp with no server time goes with its damaged copy', async () => {
  phone.set(TRIALS_KEY, JSON.stringify({ 'since-you-looked': { on: true } }));
  phone.set(SINCE_KEY, JSON.stringify({ at: null, seen: ['pr:a'] }));
  phone.set(damagedKey(SINCE_KEY), DAMAGED);
  await switchOff();
  assert.equal(phone.has(SINCE_KEY), false);
  assert.equal(phone.has(damagedKey(SINCE_KEY)), false);
});

test('a damaged stamp stays, but its copy goes', async () => {
  phone.set(TRIALS_KEY, JSON.stringify({ 'since-you-looked': { on: true } }));
  phone.set(SINCE_KEY, '{"at": ');
  phone.set(damagedKey(SINCE_KEY), DAMAGED);
  await switchOff();
  assert.equal(phone.get(SINCE_KEY), '{"at": ');
  assert.equal(phone.has(damagedKey(SINCE_KEY)), false);
});

test('switching another Trial off leaves the damaged copy alone', async () => {
  phone.set(TRIALS_KEY, JSON.stringify({ 'sleep-debt': { on: true }, 'since-you-looked': { on: true } }));
  phone.set(SINCE_KEY, JSON.stringify({ at: AT, seen: ['pr:a'] }));
  phone.set(damagedKey(SINCE_KEY), DAMAGED);
  const probe: Probe = { current: null };
  await mount(() => useTrials(), probe);
  await settle();
  await dom.act(async () => probe.current.change('sleep-debt', { on: false }));
  await settle();
  assert.equal(phone.get(damagedKey(SINCE_KEY)), DAMAGED);
});
