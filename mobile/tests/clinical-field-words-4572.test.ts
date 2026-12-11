import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { clinicalFields } from '../src/features/health/data/clinical-fields.ts';
import {
  clinicalFieldProblem,
  fieldRange,
  requiredLine,
  textLimit,
  CLINICAL_FIELD_FALLBACK,
} from '../src/features/health/data/clinical-ranges.ts';

// #4572 item 3. A disabled Save said nothing, the two required boxes were not marked, and an
// optional box out of range showed the validator's own text ("Too small: expected number to be >=10").
const numeric = (kind: 'rmr' | 'dexa') =>
  Object.values(clinicalFields[kind]).flat().filter((f) => !f.text);

test('Measured RMR: 16 and 1650.5 each get a sentence with its own range and unit', () => {
  assert.equal(
    clinicalFieldProblem('rmr', 'rmrKcal', '16'),
    'Measured RMR must be a whole number from 500 to 5,000 kcal/day.',
  );
  assert.equal(
    clinicalFieldProblem('rmr', 'rmrKcal', '1650.5'),
    'Measured RMR must be a whole number from 500 to 5,000 kcal/day.',
  );
  assert.equal(clinicalFieldProblem('rmr', 'rmrKcal', '1650'), null);
});

test('Fat-free mass: 5 names its range and unit', () => {
  assert.equal(
    clinicalFieldProblem('rmr', 'ffmKgAtTest', '5'),
    'Fat-free mass at test must be a number from 10 to 200 kg.',
  );
  assert.equal(clinicalFieldProblem('rmr', 'ffmKgAtTest', ''), null);
});

test('a percent and a unitless field read naturally', () => {
  assert.equal(clinicalFieldProblem('dexa', 'pctFat', '120'), 'Total body fat must be a number from 0 to 100%.');
  assert.equal(clinicalFieldProblem('dexa', 'tScore', '-20'), 'T-score must be a number from -15 to 15.');
});

test('no numeric field ever shows the validator’s words, whatever is typed', () => {
  for (const kind of ['rmr', 'dexa'] as const)
    for (const f of numeric(kind))
      for (const typed of ['abc', '-1e9', '99999999', '1.5', '-0.5', '1,500']) {
        const sentence = clinicalFieldProblem(kind, f.key, typed);
        if (sentence === null) continue;
        assert.doesNotMatch(sentence, /expected|too small|too big|invalid|>=|<=/i, `${f.key} ${typed}`);
        assert.match(sentence, /from .+ to /);
        if (f.unit && f.unit !== '%') assert.ok(sentence.includes(f.unit), `${f.key} names its unit`);
      }
});

test('the line under a disabled Save names the field, its range and its unit', () => {
  assert.equal(requiredLine('rmr'), 'Enter your measured RMR, 500 to 5,000 kcal/day.');
  assert.equal(requiredLine('dexa'), 'Enter your total body fat, 0 to 100%.');
});

test('exactly the two required boxes are marked, in their labels', async () => {
  const marked = [...numeric('rmr'), ...numeric('dexa')].filter((f) => f.required).map((f) => f.key);
  assert.deepEqual(marked.sort(), ['pctFat', 'rmrKcal']);
  const src = await readFile(new URL('../src/features/health/screens/ClinicalScreen.tsx', import.meta.url), 'utf8');
  assert.match(src, /field\.required \? ', required' : ''/);
  assert.match(src, /\{!requiredValid && \(/);
});

test('the keyboard flags agree with the schema: whole for integers, signed below zero', () => {
  for (const kind of ['rmr', 'dexa'] as const)
    for (const f of numeric(kind)) {
      const range = fieldRange(kind, f.key);
      assert.ok(range, `${f.key} has a range`);
      assert.equal(!!f.whole, range.whole, `${f.key} whole`);
      assert.equal(!!f.signed, range.min < 0, `${f.key} signed`);
    }
});

// Review round 1: a free-text box over its limit fell through to the validator's own words on Save.
const texts = (kind: 'rmr' | 'dexa') =>
  Object.values(clinicalFields[kind]).flat().filter((f) => f.text);

test('every free-text box has its limit from the schema and a sentence of its own when over it', () => {
  let checked = 0;
  for (const kind of ['rmr', 'dexa'] as const) {
    for (const field of texts(kind)) {
      const limit = textLimit(kind, field.key);
      assert.ok(limit !== null && limit > 0, `${kind}.${field.key} has a limit in the schema`);
      assert.equal(clinicalFieldProblem(kind, field.key, 'x'.repeat(limit)), null);
      assert.equal(clinicalFieldProblem(kind, field.key, ''), null);
      const said = clinicalFieldProblem(kind, field.key, 'x'.repeat(limit + 1));
      assert.ok(said, `${kind}.${field.key} over its limit says so`);
      assert.match(said, /^.+ can be up to [\d,]+ characters\.$/);
      assert.doesNotMatch(said, /expected|Too big|Too small|Invalid/);
      checked++;
    }
  }
  assert.ok(checked >= 3, 'the test saw the text boxes');
});

test('notes over 2,000 characters: the count is written with its comma', () => {
  const notes = texts('rmr').find((f) => f.key === 'notes');
  assert.ok(notes);
  assert.equal(clinicalFieldProblem('rmr', 'notes', 'x'.repeat(2001)), `${notes.label} can be up to 2,000 characters.`);
});

test('the Save path never shows the validator\'s own words', async () => {
  const screen = await readFile(new URL('../src/features/health/screens/ClinicalScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(screen, /issue\.message/);
  assert.match(screen, /\?\? CLINICAL_FIELD_FALLBACK\]/);
  assert.doesNotMatch(CLINICAL_FIELD_FALLBACK, /expected|Too big|Too small|Invalid/);
});
