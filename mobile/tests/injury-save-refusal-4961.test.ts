import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4961: a save the injury schema refuses is explained under the field that caused it. The real
// editor, TextField, Picker and DateField run here. Figures are made up.
const editor = here('../../src/features/workouts/components/InjuryEditor.tsx');
const textField = here('../../src/shared/ui/TextField.tsx');
const picker = here('../../src/shared/ui/Picker.tsx');
const dateField = here('../../src/shared/ui/DateField.tsx');
const pickerField = here('../../src/shared/ui/PickerField.tsx');
const stubs = here('./injury-editor-stubs.ts');
const fieldStubs = here('./textfield-stubs.ts');
const dom = await loadDom([
  {
    from: editor,
    to: stubs,
    specifiers: [
      'expo-crypto',
      '../../../shared/ui',
      '../data/WorkoutDataProvider',
      '../data/models',
      '../data/useWorkoutAction',
      '../data/useWorkoutDraft',
      '../WorkoutProvider',
    ],
  },
  { from: textField, to: stubs, specifiers: ['./AppText'] },
  {
    from: textField,
    to: fieldStubs,
    specifiers: ['./Icon', './Stack', '../theme/ThemeProvider', '../theme/text-scale', '../theme/fonts'],
  },
  { from: picker, to: stubs, specifiers: ['./AppButton', './AppText', './ListRow', './Sheet', './Stack'] },
  { from: picker, to: fieldStubs, specifiers: ['../theme/ThemeProvider'] },
  { from: dateField, to: stubs, specifiers: ['./AppButton', './AppText', './MonthCalendar', './Sheet', './Stack'] },
  { from: dateField, to: fieldStubs, specifiers: ['../theme/ThemeProvider'] },
  { from: pickerField, to: stubs, specifiers: ['./AppText', './Icon', './Pressable', './Stack'] },
  { from: pickerField, to: fieldStubs, specifiers: ['../theme/ThemeProvider'] },
]);
const { InjuryEditor } = await import(editor);
const { sim } = await import('./fixtures/injury-editor-stubs.ts');

const doc = () => (globalThis as unknown as { document: Document }).document;
const button = (start: string) =>
  [...doc().querySelectorAll('button')].find((b) =>
    [b.getAttribute('aria-label') ?? '', b.textContent!].some((text) => text.startsWith(start)),
  )!;
/** The announced error line in the same field as `element`, or ''. */
const errorBeside = (element: Element) =>
  element.closest('[data-ui=Stack]')?.querySelector('[aria-live]')?.textContent ?? '';
const notes = () => doc().querySelector('[aria-label="Notes"]') as HTMLTextAreaElement;
const headerAndNotice = () =>
  [...doc().querySelectorAll('[data-ui=status], [data-ui=notice]')].map((e) => e.textContent).join('');
let drawn = 0;
async function open(draft: Record<string, unknown>) {
  sim.saved.length = 0;
  sim.draft = draft;
  await dom.act(async () => dom.root.render(dom.h(InjuryEditor, { key: ++drawn, stable: true, onSaved() {} })));
}
const save = () => dom.click('Save injury');
after(() => dom.act(async () => dom.root.render(null)));

test('no muscle chosen: the sentence sits under the Muscle row, and choosing one clears it', async () => {
  await open({});
  await save();
  assert.equal(errorBeside(button('Muscle,')), 'Choose which muscle is injured, then save again.');
  assert.equal(headerAndNotice(), '');
  assert.equal(sim.saved.length, 0);
  await dom.act(async () => button('Muscle,').click());
  await dom.click('quads');
  assert.equal(errorBeside(button('Muscle,')), '');
  await save();
  assert.equal(sim.saved.length, 1);
});

test('a date the schema refuses is explained under Started date', async () => {
  await open({ muscleName: 'quads', startedDate: '2026-02-31' });
  await save();
  assert.equal(errorBeside(button('2026-02-31')), 'Choose the day it started from the calendar, then save again.');
  assert.equal(headerAndNotice(), '');
  assert.equal(sim.saved.length, 0);
});

test('notes over the limit are explained under Notes, which keeps what was typed', async () => {
  const long = 'a'.repeat(1001);
  await open({ muscleName: 'quads', notes: long });
  await save();
  assert.equal(errorBeside(notes()), 'Notes can be up to 1000 characters. Shorten them, then save again.');
  assert.equal(notes().value.length, 1001);
  assert.equal(headerAndNotice(), '');
  assert.equal(sim.saved.length, 0);
});
