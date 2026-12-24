import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { bodyRead } from './fixtures/trials-chapters-stubs.ts';
import { control, phone } from './fixtures/trials-stored-stubs.ts';
import {
  SHOES_KEY,
  SHOES_MAX,
  SHOES_NOTE,
  parseShoes,
  readShoes,
  runListStart,
  saveShoes,
  shoeCards,
  shoeError,
  withShoe,
  withoutShoe,
} from '../src/features/trials/data/shoe-mileage.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

// Shoe mileage. Made-up shoes and runs; the clock is held at local midday of the fixture day before every test (#4855, #4901).
const TODAY = '2026-12-16';
const run = (date: string, distanceKm: number | null, activityType = 'run') => ({ date, activityType, distanceKm });
const LOGS = [run('2026-12-15', 10.2), run('2026-12-01', 5), run('2026-11-20', 8), run('2026-11-02', 12.5), run('2026-12-10', 4, 'walk'), run('2026-12-12', null)];
const SHOES = [
  { date: '2026-11-15', name: 'Road shoes' },
  { date: '2026-10-01', name: 'Trail shoes' },
];

test('runs since the start day with no distance saved say so, not "No runs"', () => {
  const [card] = shoeCards([run('2026-12-12', null), run('2026-12-13', 0)], [{ date: '2026-12-01', name: 'Road shoes' }], TODAY);
  assert.deepEqual(card.lines, ['Runs since then have no distance saved']);
  assert.deepEqual(shoeCards([run('2026-11-01', null)], [{ date: '2026-12-01', name: 'Road shoes' }], TODAY)[0].lines, ['No runs since that day'], 'a run before the start day is not since it');
});

test('a full history: the distance is the runs from the start day to today, each shoe its own', () => {
  const [road, trail] = shoeCards(LOGS, SHOES, TODAY);
  assert.equal(road.title, 'Road shoes');
  assert.equal(road.count, 'Since 15 Nov');
  assert.deepEqual(road.lines, ['23.2 km in 3 runs']);
  assert.equal(trail.title, 'Trail shoes');
  assert.deepEqual(trail.lines, ['35.7 km in 4 runs']);
  assert.equal(road.spoken, 'Road shoes. Since 15 Nov. 23.2 km in 3 runs');
});

test('a run on the start day counts, a walk and a run with no distance do not, and a short history says none', () => {
  assert.deepEqual(shoeCards([run('2026-12-01', 5)], [{ date: '2026-12-01', name: 'A' }], TODAY)[0].lines, ['5.00 km in 1 run']);
  assert.deepEqual(shoeCards(LOGS, [{ date: '2026-12-16', name: 'New' }], TODAY)[0].lines, ['No runs since that day'], 'a shoe started today, with none yet');
  assert.deepEqual(shoeCards([], SHOES, TODAY).map((c) => c.lines[0]), ['No runs since that day', 'No runs since that day']);
  assert.deepEqual(shoeCards(LOGS, [], TODAY), []);
});

test('a start day before the run list says the earlier runs are not counted, never a total that reads as the whole', () => {
  assert.equal(runListStart(TODAY), '2026-09-18');
  const [old] = shoeCards([run('2026-09-10', 20), run('2026-09-20', 6)], [{ date: '2026-06-01', name: 'Old pair' }], TODAY);
  assert.equal(old.lines[0], '6.00 km in 1 run');
  assert.match(old.lines[1], /^Your start date is before 18 Sept, the first day the run list reaches, so earlier runs are not counted\.$/);
  assert.ok(old.spoken.includes('earlier runs are not counted'));
  assert.equal(shoeCards([run('2026-09-18', 3)], [{ date: '2026-09-18', name: 'Edge' }], TODAY)[0].lines.length, 1, 'a start on the list’s first day loses nothing');
});

test('there is no reminder, limit or replace wording', () => {
  const words = [SHOES_NOTE, ...shoeCards(LOGS, SHOES, TODAY).flatMap((c) => c.lines)].join(' ');
  assert.doesNotMatch(words, /replace|retire|worn|limit of|should|time to|remind(?!er)/i);
  assert.match(SHOES_NOTE, /no reminder, no limit/);
});

test('adding is checked: a name, a date, today or earlier, no repeated name, a limit', () => {
  assert.equal(shoeError(SHOES, 'Spikes', '2026-12-01', TODAY), null);
  assert.match(shoeError(SHOES, '   ', '2026-12-01', TODAY)!, /name of 1 to 40/);
  assert.match(shoeError(SHOES, 'Spikes', 'soon', TODAY)!, /year-month-day/);
  assert.match(shoeError(SHOES, 'Spikes', '2026-12-17', TODAY)!, /today or earlier/);
  assert.match(shoeError(SHOES, 'road SHOES', '2026-12-01', TODAY)!, /already here/);
  const many = Array.from({ length: SHOES_MAX }, (_, i) => ({ date: '2026-01-01', name: `Pair ${i}` }));
  assert.match(shoeError(many, 'More', '2026-12-01', TODAY)!, /up to 8/);
  assert.deepEqual(withShoe(SHOES, '  Spikes ', '2026/12/01').map((s) => s.name), ['Spikes', 'Road shoes', 'Trail shoes']);
  assert.deepEqual(withoutShoe(SHOES, 'Road shoes'), [SHOES[1]]);
});

test('what is stored is read back; a damaged entry is dropped alone and a damaged value is a failed read', async () => {
  assert.deepEqual(parseShoes(JSON.stringify([...SHOES, { date: 'bad', name: 'x' }, { date: '2026-11-03', name: 'road shoes' }, 7])), SHOES);
  assert.deepEqual(parseShoes(null), []);
  const db = sqliteFixture();
  const local = await createLocalStorage(db.database);
  const one = local.account('https://example.test', 'one');
  const two = local.account('https://example.test', 'two');
  await saveShoes(one, SHOES);
  assert.deepEqual(await readShoes(one), SHOES);
  assert.deepEqual(await readShoes(two), [], 'another account sees none');
  await one.set(SHOES_KEY, '{not json');
  await assert.rejects(() => readShoes(one), /could not be parsed/);
  assert.equal((await one.get(`${SHOES_KEY}.damaged`)) !== null, true, 'a copy of the damaged value is kept');
});

const stubs = here('./trials-chapters-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const STORE = ['../../../core/storage/StorageProvider', '../../account/AccountProvider'];
const dom = await loadDom([
  { from: src('data/useTrialStored.ts'), to: stubs, specifiers: STORE },
  {
    from: src('screens/CardioTrialScreen.tsx'),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/GroupCard', '../components/SaveFailedNote'],
  },
  { from: src('components/StoredFailedCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StartAgain.tsx'), to: stubs, specifiers: [UI] },
]);
const { CardioTrialScreen } = await import('../src/features/trials/screens/CardioTrialScreen.tsx');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const labels = () => [...doc().querySelectorAll('[data-ui="GroupCard"]')].map((el) => el.getAttribute('aria-label') ?? '');
const settle = () => dom.act(async () => dom.wait(20));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(CardioTrialScreen, { onBack: () => {} })));
  await settle();
};
const clickLabel = async (label: string) => {
  const button = doc().querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  assert.ok(button, `no button labelled "${label}"`);
  await dom.act(async () => {
    button.click();
    await dom.wait(0);
  });
};
const type = async (label: string, value: string) => {
  const input = doc().querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
  const win = doc().defaultView as unknown as { HTMLInputElement: typeof HTMLInputElement; Event: typeof Event };
  await dom.act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
};
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 12, 0, 0) });
  phone.clear();
  control.down = false;
  control.failSets = false;
  control.sets = 0;
  bodyRead.data = { activityLogs: LOGS };
  bodyRead.error = null;
  bodyRead.loading = false;
  clearHeldTrialStored();
});
afterEach(async () => {
  mock.timers.reset();
  await dom.act(async () => dom.root.render(null));
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('rendered: stored shoes show one stop each, and removing one is saved on this phone', async () => {
  phone.set(SHOES_KEY, JSON.stringify(SHOES));
  await render();
  assert.deepEqual(labels(), ['Road shoes. Since 15 Nov. 23.2 km in 3 runs', 'Trail shoes. Since 1 Oct. 35.7 km in 4 runs']);
  await clickLabel('Remove Road shoes');
  await settle();
  assert.equal(labels().length, 1);
  assert.deepEqual(JSON.parse(phone.get(SHOES_KEY)!), [SHOES[1]]);
});

test('rendered: removing the last shoe, and "Delete my shoes", leave no .damaged copy', async () => {
  phone.set(SHOES_KEY, JSON.stringify([SHOES[0]]));
  phone.set(`${SHOES_KEY}.damaged`, '[{"raw":"[broken","at":"2026-12-01T00:00:00.000Z"}]');
  await render();
  await clickLabel('Remove Road shoes');
  await settle();
  assert.equal(phone.has(SHOES_KEY), false);
  assert.equal(phone.has(`${SHOES_KEY}.damaged`), false, 'removing the last shoe leaves no copy');
  await dom.act(async () => dom.root.render(null));
  clearHeldTrialStored();
  phone.set(SHOES_KEY, JSON.stringify(SHOES));
  phone.set(`${SHOES_KEY}.damaged`, '[{"raw":"[broken","at":"2026-12-01T00:00:00.000Z"}]');
  await render();
  await dom.click('Delete my shoes');
  assert.equal(phone.has(SHOES_KEY), true, 'asking changes nothing');
  await dom.click('Delete my shoes');
  await settle();
  assert.equal(phone.has(SHOES_KEY), false);
  assert.equal(phone.has(`${SHOES_KEY}.damaged`), false, 'Delete my shoes removes the copies too');
});

test('rendered: adding a shoe checks it, saves it on this phone, and says when the save failed', async () => {
  await render();
  assert.match(text(), /Add a shoe and the day you started wearing it/);
  await dom.click('Add shoe');
  assert.match(text(), /name of 1 to 40/);
  assert.equal(phone.get(SHOES_KEY), undefined, 'nothing saved for a refused shoe');
  await type('Shoe name', 'Spikes');
  await type('Start date (year-month-day)', '2026-12-01');
  await dom.click('Add shoe');
  await settle();
  assert.deepEqual(JSON.parse(phone.get(SHOES_KEY)!), [{ date: '2026-12-01', name: 'Spikes' }]);
  assert.deepEqual(labels(), ['Spikes. Since 1 Dec. 15.2 km in 2 runs']);
  control.failSets = true;
  await type('Shoe name', 'Flats');
  await dom.click('Add shoe');
  await settle();
  assert.ok(doc().querySelector('[role="alert"]'), 'a failed save is said, with the screen on what was given');
});

test('rendered: an unread value shows the failed card with Retry, and a failed run read the failed-read card over shoes still listed', async () => {
  phone.set(SHOES_KEY, JSON.stringify(SHOES));
  control.down = true;
  await render();
  assert.match(text(), /Couldn’t read what you saved/);
  assert.equal(control.sets, 0, 'nothing is written over a value that could not be read');
  control.down = false;
  await dom.click('Retry');
  await settle();
  assert.equal(labels().length, 2);
  bodyRead.data = null;
  bodyRead.error = 'down';
  await render();
  assert.match(text(), /Couldn’t load your activities/);
  assert.deepEqual(labels(), [
    'Road shoes. Since 15 Nov. The distance could not be loaded.',
    'Trail shoes. Since 1 Oct. The distance could not be loaded.',
  ]);
});

test('it is under Other cardio, forgets only the run list when off, and keeps what was typed', () => {
  assert.equal(trialById('cardio')!.screen, 'more-trial-cardio');
  assert.deepEqual(TRIAL_VIEWS.cardio(), TRIAL_VIEWS.runs());
  assert.match(switchOffNoteFor('cardio'), /keeps your shoe names and start dates on this phone/);
});

test('#5113: the note says treadmill sessions are left out', () => {
  assert.match(SHOES_NOTE, /Treadmill sessions are not counted\./);
});
