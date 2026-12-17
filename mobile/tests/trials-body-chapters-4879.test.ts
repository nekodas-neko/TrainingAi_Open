import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { bodyRead } from './fixtures/trials-chapters-stubs.ts';
import { control, phone } from './fixtures/trials-stored-stubs.ts';
import {
  CHAPTERS_KEY,
  CHAPTERS_MAX,
  chapterCards,
  chapterError,
  parseChapters,
  readChapters,
  saveChapters,
  withChapter,
  withoutChapter,
} from '../src/features/trials/data/body-chapters.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

// #4879 idea 8: Body chapters. Made-up readings; the clock is held at local midday of the fixture day (#4855).
const TODAY = '2026-12-17';
const row = (date: string, weightKg: number | null, extra: Record<string, unknown> = {}) => ({ date, weightKg, ...extra });
const ROWS = [
  row('2026-10-01', 82.0, { waistCm: 90 }),
  row('2026-10-20', 81.4, { waistCm: 89.5 }),
  row('2026-11-03', 80.9, { waistCm: 89, fatFreeMassKg: 62.1, skeletalMusclePct: 40.2 }),
  row('2026-11-20', 80.1, { waistCm: 88 }),
  row('2026-12-10', 79.8, { fatFreeMassKg: 62.9 }),
];
const CHAPTERS = [
  { date: '2026-10-01', name: 'First block' },
  { date: '2026-11-03', name: 'Second block' },
];

test('two chapters give separate figures, and a reading on a start date belongs to the later chapter', () => {
  const [one, two] = chapterCards(ROWS, CHAPTERS, TODAY);
  assert.equal(one.title, 'First block');
  assert.match(one.count, /^1 Oct to 2 Nov · 33 days$/);
  assert.equal(one.lines[0].text, 'Weight: 82.0 kg on 1 Oct to 81.4 kg on 20 Oct, −0.6 kg (2 readings)');
  assert.equal(one.lines[0].readings, 2, '3 Nov is the later chapter’s reading, not this one’s');
  assert.equal(two.title, 'Second block');
  assert.match(two.count, /^3 Nov to 17 Dec · 45 days$/);
  assert.equal(two.lines[0].text, 'Weight: 80.9 kg on 3 Nov to 79.8 kg on 10 Dec, −1.1 kg (3 readings)');
  assert.equal(two.lines[0].readings, 3);
});

test('one reading in a chapter says not enough readings, and a scale figure with none is not a row', () => {
  const [one, two] = chapterCards(ROWS, CHAPTERS, TODAY);
  assert.deepEqual(one.lines.map((l) => l.key), ['weightKg', 'waistCm'], 'no scale in the first chapter');
  const mass = two.lines.find((l) => l.key === 'fatFreeMassKg')!;
  assert.equal(mass.text, 'Fat-free mass: 62.1 kg on 3 Nov to 62.9 kg on 10 Dec, +0.8 kg (2 readings)', 'the scale’s own stored readings, none worked out');
  const sparse = chapterCards(ROWS, [{ date: '2026-12-01', name: 'Short' }], TODAY)[0];
  assert.equal(sparse.lines[0].text, 'Weight: not enough readings yet: 1 of at least 2');
  assert.equal(sparse.lines.find((l) => l.key === 'waistCm')!.text, 'Waist: not enough readings yet: 0 of at least 2');
  assert.ok(!/because|good|bad|goal|target/i.test(sparse.spoken));
});

test('removing a chapter date merges the two stretches into the earlier one', () => {
  const merged = chapterCards(ROWS, withoutChapter(CHAPTERS, '2026-11-03'), TODAY);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].lines[0].readings, 5);
  assert.equal(merged[0].lines[0].text, 'Weight: 82.0 kg on 1 Oct to 79.8 kg on 10 Dec, −2.2 kg (5 readings)');
});

test('readings before the first start date are in no chapter, and no chapters is no cards', () => {
  assert.equal(chapterCards(ROWS, [{ date: '2026-11-04', name: 'Late' }], TODAY)[0].lines[0].readings, 2);
  assert.deepEqual(chapterCards(ROWS, [], TODAY), []);
});

test('adding is checked: a date, a name, today or earlier, no repeat, a limit', () => {
  assert.equal(chapterError(CHAPTERS, '2026-11-20', 'Holiday', TODAY), null);
  assert.match(chapterError(CHAPTERS, 'soon', 'Holiday', TODAY)!, /year-month-day/);
  assert.match(chapterError(CHAPTERS, '2026-12-18', 'Holiday', TODAY)!, /today or earlier/);
  assert.match(chapterError(CHAPTERS, '2026-11-20', '   ', TODAY)!, /name of 1 to 40/);
  assert.match(chapterError(CHAPTERS, '2026-11-03', 'Again', TODAY)!, /already starts/);
  const many = Array.from({ length: CHAPTERS_MAX }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, name: 'x' }));
  assert.match(chapterError(many, '2026-06-01', 'More', TODAY)!, /up to 12/);
  assert.deepEqual(withChapter(CHAPTERS, '2026/11/20', '  Holiday  ').map((c) => c.date), ['2026-10-01', '2026-11-03', '2026-11-20']);
});

test('what is stored is read back; a damaged entry is dropped alone and a damaged value is a failed read', async () => {
  assert.deepEqual(parseChapters(JSON.stringify([...CHAPTERS, { date: 'bad', name: 'x' }, { date: '2026-11-03', name: 'Repeat' }, 7])), CHAPTERS);
  assert.deepEqual(parseChapters(null), []);
  const db = sqliteFixture();
  const local = await createLocalStorage(db.database);
  const one = local.account('https://example.test', 'one');
  const two = local.account('https://example.test', 'two');
  await saveChapters(one, CHAPTERS);
  assert.deepEqual(await readChapters(one), CHAPTERS);
  assert.deepEqual(await readChapters(two), [], 'another account sees none');
  await one.set(CHAPTERS_KEY, '{not json');
  await assert.rejects(() => readChapters(one), /could not be parsed/);
  assert.equal(await one.get(`${CHAPTERS_KEY}.damaged`) !== null, true, 'a copy of the damaged value is kept');
});

const stubs = here('./trials-chapters-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const STORE = ['../../../core/storage/StorageProvider', '../../account/AccountProvider'];
const dom = await loadDom([
  { from: src('data/useTrialStored.ts'), to: stubs, specifiers: STORE },
  {
    from: src('screens/BodyChaptersTrialScreen.tsx'),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/GroupCard', '../components/SaveFailedNote'],
  },
  { from: src('components/StoredFailedCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StartAgain.tsx'), to: stubs, specifiers: [UI] },
]);
const { BodyChaptersTrialScreen } = await import('../src/features/trials/screens/BodyChaptersTrialScreen.tsx');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const labels = () => [...doc().querySelectorAll('[data-ui="GroupCard"]')].map((el) => el.getAttribute('aria-label') ?? '');
const settle = () => dom.act(async () => dom.wait(20));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(BodyChaptersTrialScreen, { onBack: () => {} })));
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
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) }); // 12:00 in UTC+10; the screen's zone is UTC, so still the 17th
  phone.clear();
  control.down = false;
  control.failSets = false;
  control.sets = 0;
  bodyRead.data = { measuredOverview: ROWS };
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

test('rendered: stored chapters show one stop each with their words, and removing one merges them', async () => {
  phone.set(CHAPTERS_KEY, JSON.stringify(CHAPTERS));
  await render();
  assert.equal(labels().length, 2);
  assert.ok(labels()[1].startsWith('Second block, 3 Nov to 17 Dec · 45 days. Weight: 80.9 kg on 3 Nov to 79.8 kg on 10 Dec'), labels()[1]);
  await clickLabel('Remove the start date of Second block');
  await settle();
  assert.equal(labels().length, 1);
  assert.deepEqual(JSON.parse(phone.get(CHAPTERS_KEY)!), [CHAPTERS[0]]);
});

test('rendered: adding a chapter checks it, saves it on this phone, and says when the save failed', async () => {
  await render();
  assert.match(text(), /Add a start date and a name/);
  await type('Start date (year-month-day)', '2026-11-03');
  await dom.click('Add chapter');
  assert.match(text(), /name of 1 to 40/);
  assert.equal(phone.get(CHAPTERS_KEY), undefined, 'nothing saved for a refused chapter');
  await type('Chapter name', 'Holiday');
  await dom.click('Add chapter');
  await settle();
  assert.deepEqual(JSON.parse(phone.get(CHAPTERS_KEY)!), [{ date: '2026-11-03', name: 'Holiday' }]);
  assert.equal(labels().length, 1);
  control.failSets = true;
  await type('Chapter name', 'Trip');
  await type('Start date (year-month-day)', '2026-12-01');
  await dom.click('Add chapter');
  await settle();
  assert.ok(doc().querySelector('[role="alert"]'), 'a failed save is said, with the screen on what was given');
});

test('rendered: an unread value shows the failed card with Retry, a failed body read the failed-read message', async () => {
  phone.set(CHAPTERS_KEY, JSON.stringify(CHAPTERS));
  control.down = true;
  await render();
  assert.match(text(), /Couldn’t read what you saved/);
  assert.equal(control.sets, 0);
  control.down = false;
  await dom.click('Retry');
  await settle();
  assert.equal(labels().length, 2);
  bodyRead.data = null;
  bodyRead.error = 'down';
  await render();
  assert.match(text(), /Couldn’t load your readings/);
  await dom.click('Retry');
  assert.equal(bodyRead.refreshed, 1);
});

test('Body chapters is in the hub in the hub’s style, forgets the shared year of rows, and keeps what was typed when off', () => {
  const trial = trialById('body-chapters')!;
  assert.equal(trial.screen, 'more-trial-body-chapters');
  assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100 && trial.sentence.endsWith('.'), String(trial.sentence.length));
  assert.equal(TRIAL_VIEWS['body-chapters']().length, 1);
  assert.match(switchOffNoteFor('body-chapters'), /keeps your chapter names and dates/);
});
