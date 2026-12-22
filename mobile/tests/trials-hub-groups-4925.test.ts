import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { button, dom, group, groups, leave, newPhone, opened, press, rows, search, showHub, subtitle, switches, text } from './fixtures/trials-hub-screen-4925.ts';
import { TRIALS, TRIAL_GROUPS, trialById } from '../src/features/trials/registry.ts';
import { groupLine, moreTrialsLine, onLine } from '../src/features/trials/data/hub-list.ts';
import { readTrialState, updateTrial } from '../src/features/trials/data/trial-state.ts';

const stubs = await import('./fixtures/trials-hub-stubs-4925.ts');
const inGroup = (id: string) => TRIALS.filter((trial) => trial.group === id);
const running = inGroup('running');

test('the hub opens with seven closed groups and no Trial drawn', async () => {
  await newPhone();
  await showHub();
  assert.equal(groups().length, 7);
  TRIAL_GROUPS.forEach(({ id, name }, index) => {
    assert.equal(groups()[index], `${name}${groupLine(inGroup(id).length, 0)}${onLine(0)}`);
    assert.equal(group(name).getAttribute('aria-expanded'), 'false');
    assert.equal(group(name).getAttribute('aria-label'), `${name}, ${inGroup(id).length} Trials, 0 on`);
  });
  assert.equal(rows().length, 0);
  assert.equal(switches().length, 0);
  assert.equal(subtitle(), `0 on of ${TRIALS.length} to try`);
  await leave();
});

test('the header, the group rows and More count the same switches', async () => {
  const storage = await newPhone();
  await updateTrial(storage, 'race-times', { on: true });
  await updateTrial(storage, 'best-efforts', { on: true });
  await updateTrial(storage, 'food-gap', { on: true });
  await showHub();
  assert.equal(subtitle(), `3 on of ${TRIALS.length} to try`);
  assert.match(group('Running and cardio').textContent, /Trials2 on$/);
  assert.match(group('Food').textContent, /Trials1 on$/);
  assert.equal(moreTrialsLine(await readTrialState(storage)), `3 on · ${TRIALS.length} to try`);
  assert.ok(button(`On 3`));
  await leave();
});

test('an open group draws its Trials as short rows, and stays open on the next visit', async () => {
  await newPhone();
  await showHub();
  await press(group('Running and cardio'));
  assert.equal(group('Running and cardio').getAttribute('aria-expanded'), 'true');
  assert.equal(rows().length, running.length);
  assert.equal(switches().length, running.length);
  assert.equal(button(`Open ${running[0].name}`), undefined, 'no Open while off');
  await leave();
  await showHub();
  assert.equal(rows().length, running.length);
  await press(group('Running and cardio'));
  assert.equal(rows().length, 0);
  await leave();
});

test('which groups are open is kept on the phone, so a later run of the app has them open', async () => {
  const storage = await newPhone();
  await storage.set('trials.hub.v1', JSON.stringify({ open: ['food'] }));
  await showHub();
  assert.equal(group('Food').getAttribute('aria-expanded'), 'true');
  assert.equal(rows().length, inGroup('food').length);
  await press(group('Friends'));
  assert.deepEqual(JSON.parse((await storage.get('trials.hub.v1'))!).open, ['food', 'friends']);
  await leave();
});

test('switching on from a short row saves it and offers Open', async () => {
  const storage = await newPhone();
  await showHub();
  await press(group('Running and cardio'));
  const trial = running[0];
  await press(button(`Try ${trial.name}`));
  assert.equal((await readTrialState(storage))[trial.id].on, true);
  assert.equal(subtitle(), `1 on of ${TRIALS.length} to try`);
  await press(button(`Open ${trial.name}`));
  assert.equal(opened.at(-1), trial.screen);
  await leave();
});

test('switching one Trial re-draws its row and no other', async () => {
  await newPhone();
  await showHub();
  await press(group('Running and cardio'));
  stubs.drawn.length = 0;
  await press(button(`Try ${running[0].name}`));
  assert.deepEqual(stubs.drawn, [`Try ${running[0].name}`]);
  await leave();
});

test('a short row opens into the Trial’s card, with Keep, Drop and the note', async () => {
  const storage = await newPhone();
  const trial = trialById('race-times')!;
  await updateTrial(storage, trial.id, { on: true, note: 'A made-up note.' });
  await showHub();
  await press(group('Running and cardio'));
  assert.equal(button(`Keep ${trial.name}`), undefined);
  await press(button(`${trial.name}. ${trial.sentence}`));
  assert.ok((globalThis as any).document.querySelector(`[aria-label="Note on ${trial.name}"]`));
  assert.equal((globalThis as any).document.querySelector('input[aria-label^="Note on"]').value, 'A made-up note.');
  assert.equal(rows().length, running.length - 1, 'one card, the rest still short rows');
  await press(button(`Keep ${trial.name}`));
  assert.equal((await readTrialState(storage))[trial.id].verdict, 'keep');
  await press(button(`Show less of ${trial.name}`));
  assert.equal(rows().length, running.length);
  await leave();
});

test('search finds names and sentences, under their group, whatever is open', async () => {
  await newPhone();
  await showHub();
  await search('  SHOE ');
  assert.deepEqual(groups().map((row) => row.replace(/\d.*/, '')), ['Running and cardio']);
  assert.equal(rows().length, 1);
  await search("friends' pr wall");
  assert.equal(rows().length, 1, 'a typed apostrophe finds the curly one');
  await search('days since their best estimated');
  assert.deepEqual(groups().map((row) => row.replace(/\d.*/, '')), ['Lifting and plans']);
  await search('nothing is called this');
  assert.equal(groups().length, 0);
  assert.match(text(), /No Trials match\./);
  await search('');
  assert.equal(groups().length, 7);
  assert.equal(rows().length, 0);
  await leave();
});

test('the On filter shows only Trials that are switched on', async () => {
  const storage = await newPhone();
  await updateTrial(storage, 'food-gap', { on: true });
  await showHub();
  await press(button('On 1'));
  assert.deepEqual(groups().map((row) => row.replace(/\d.*/, '')), ['Food']);
  assert.equal(rows().length, 1);
  await press(button(`Try ${trialById('food-gap')!.name}`));
  assert.match(text(), /No Trials are switched on\./);
  await press(button(`All ${TRIALS.length}`));
  assert.equal(groups().length, 7);
  await leave();
});

test('a short row nests no control inside another', () => {
  const row = readFileSync(new URL('../src/features/trials/components/TrialShortRow.tsx', import.meta.url), 'utf8');
  const area = row.slice(row.indexOf('<Pressable'), row.indexOf('</Pressable>'));
  assert.doesNotMatch(area, /AppButton|SwitchRow/);
  assert.match(area, /numberOfLines=\{1\}/);
  assert.ok(dom);
});
