import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { SAVE_FAILED_NOTE } from '../src/features/trials/data/trial-state.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4825: one "could not save" note, one wording, one severity.
const stubs = here('./trials-screen-stubs.ts');
const dom = await loadDom([
  { from: here('../../src/features/trials/components/SaveFailedNote.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
]);
const { SaveFailedNote } = await import('../src/features/trials/components/SaveFailedNote.tsx');
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the note renders its one wording, announced as an alert', async () => {
  await dom.act(async () => dom.root.render(dom.h(SaveFailedNote, null)));
  const alert = (globalThis as unknown as { document: Document }).document.querySelector('[role=alert]');
  assert.equal(alert?.textContent, SAVE_FAILED_NOTE);
  assert.match(SAVE_FAILED_NOTE, /^Couldn’t save that\. .* not saved on this phone\. Try it again\.$/);
});

test('no Trial writes its own "could not save" line: every one uses the shared note', () => {
  const root = new URL('../src/features/trials/', import.meta.url);
  const own: string[] = [];
  const using: string[] = [];
  for (const dir of ['screens', 'components']) {
    for (const file of readdirSync(new URL(`${dir}/`, root))) {
      const text = readFileSync(new URL(`${dir}/${file}`, root), 'utf8');
      if (file !== 'SaveFailedNote.tsx' && /Couldn’t save|not saved on this phone/.test(text)) own.push(file);
      if (text.includes('<SaveFailedNote />')) using.push(file);
    }
  }
  assert.deepEqual(own, []);
  for (const needle of ['BedAndWake', 'PacePlanner', 'PlatesAndWarmUp', 'MainLifts', 'MorningTags', 'TargetsAndStreaks', 'Checklist', 'SleepDebt', 'MorningTest', 'TrialCard'])
    assert.ok(using.some((f) => f.startsWith(needle)), `${needle} uses the shared note`);
});
