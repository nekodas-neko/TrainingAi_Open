// #5324: a save refused by its schema says one plain sentence, never the schema's JSON, and the
// program editor marks what is empty. Made-up values.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PhaseSetWriteBody } from '@trainingai/shared/validation/phase-set';
import { SavedMealSchema } from '@trainingai/shared/validators/saved-meal';
import { MEAL_WORDS } from '../src/features/nutrition/data/food-values.ts';
import { PROGRAM_WORDS, programPayload, type ProgramDraft } from '../src/features/programs/editor-model.ts';
import { checked, REFUSED_FALLBACK, refusalSentence, RefusedValue } from '../src/core/validation/refused.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

const draft = (over: Record<string, unknown> = {}, session: Record<string, unknown> = {}, lift = 'Made-up lift') =>
  ({
    name: 'Made-up plan',
    sessions: [{ name: 'Day one', exercises: [{ exerciseName: lift }], ...session }],
    ...over,
  }) as unknown as ProgramDraft;

const said = (input: ProgramDraft) => {
  try {
    programPayload(input);
  } catch (error) {
    return (error as Error).message;
  }
  return null;
};

test('each rule a program save checks is worded', () => {
  assert.equal(said(draft({ name: '' })), 'Give the program a name.');
  assert.equal(said(draft({}, { name: '' })), 'Give every session a name.');
  assert.equal(said(draft({}, {}, '')), 'Choose an exercise in every empty slot.');
  assert.equal(said(draft({}, { timeBudgetMinutes: 5000 })), 'A session’s time limit can be at most 1440.');
  assert.equal(said(draft({}, { timeBudgetMinutes: 30.5 })), 'A session’s time limit must be a whole number.');
  assert.equal(said(draft({}, { timeBudgetMinutes: Number.NaN })), 'Enter a session’s time limit as a number.');
  assert.equal(
    said(draft({ schedule: { type: 'rotation', restAfterN: 9999 } })),
    'The number of sessions before a rest can be at most 1000.',
  );
  // Anything without its own words still says no JSON.
  assert.equal(said(draft({ trainingGoal: 4 })), REFUSED_FALLBACK);
  assert.equal(said(draft()), null);
});

test('a name too long is worded, and any other failure is left to its own message', () => {
  const words = { name: { label: 'the phase set name' } };
  assert.throws(
    () => checked(PhaseSetWriteBody, { name: 'a'.repeat(101), phases: [] }, words),
    new RefusedValue('The phase set name can be at most 100 characters.'),
  );
  assert.equal(refusalSentence(new Error('offline'), PROGRAM_WORDS), null);
});

const editorFile = here('../../src/features/programs/SessionEditor.tsx');
const stubs = here('./refused-mark-stubs-5324.ts');
const dom = await loadDom([
  {
    from: editorFile,
    to: stubs,
    specifiers: ['../../shared/ui', '../../shared/theme/ThemeProvider', './ExerciseChooser',
      './SessionIconPicker', './RepRangeRow', 'expo-crypto', 'react-native'],
  },
]);
const { SessionEditor } = await import(editorFile);
const { marked } = await import(stubs);

test('after Save the empty session name and exercise slot are marked and their rows opened', async () => {
  const value = draft({}, { id: 's', name: '', exercises: [{ id: 'e', exerciseName: '' }] });
  const render = (pressed?: { count: number; ids: Set<string> }, draftNow = value) =>
    dom.act(async () =>
      dom.root.render(dom.h(SessionEditor, { draft: draftNow, index: 0, pressed, library: [], styles: [], onChange() {} })));
  await render();
  assert.equal(marked.fields['Session name'], undefined, 'nothing is marked before a save');
  assert.equal(marked.fields.Exercise, undefined);
  await render({ count: 1, ids: new Set(['s', 'e']) });
  assert.equal(marked.fields['Session name'], 'Give every session a name.');
  assert.equal(marked.fields.Exercise, 'Choose an exercise in every empty slot.');
  assert.equal(marked.opened['Session 1'], 1);
  assert.equal(marked.opened['Choose exercise'], 1);
});

test('a slot added since the last press of Save is not marked until the next one', async () => {
  const value = draft({}, { id: 's', name: 'Day one', exercises: [{ id: 'new', exerciseName: '' }] });
  const render = (ids: string[], count: number) =>
    dom.act(async () =>
      dom.root.render(dom.h(SessionEditor,
        { draft: value, index: 0, pressed: { count, ids: new Set(ids) }, library: [], styles: [], onChange() {} })));
  await render(['s'], 1);
  assert.equal(marked.fields.Exercise, undefined);
  assert.equal(marked.opened['Choose exercise'], 0);
  assert.equal(marked.opened['Day one'], 0);
  await render(['s', 'new'], 2);
  assert.equal(marked.fields.Exercise, 'Choose an exercise in every empty slot.');
});

test('a bad name in a recipe save is worded for the recipe and an ingredient alike', () => {
  const said = (value: unknown) =>
    refusalSentence(SavedMealSchema.safeParse(value).error, MEAL_WORDS);
  const long = 'a'.repeat(121);
  assert.equal(said({ name: long, items: [{ foodItemId: '10000000-0000-4000-8000-000000000001', quantityMultiplier: 1 }] }),
    'A name can be at most 120 characters.');
  assert.equal(said({ name: '', items: [{ foodItemId: '10000000-0000-4000-8000-000000000001', quantityMultiplier: 1 }] }),
    'Give the recipe and every ingredient a name.');
});
