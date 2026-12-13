import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { flipSign, parseDecimalInput } from '../src/shared/decimal-input.ts';
import { clinicalFields } from '../src/features/health/data/clinical-fields.ts';
import { clinicalFieldProblem } from '../src/features/health/data/clinical-ranges.ts';
import { clinicalPayload } from '../src/features/health/data/clinical.ts';

// #4572 item 1: the Samsung number pad has no minus, so a signed box gets a ± key.
test('the ± key flips the sign and keeps the rest of the text', () => {
  assert.equal(flipSign('1.5'), '-1.5');
  assert.equal(flipSign('-1.5'), '1.5');
  assert.equal(flipSign('1,5'), '-1,5');
  assert.equal(flipSign(''), '-');
  assert.equal(flipSign('-'), '');
  assert.equal(flipSign('−1.5'), '1.5');
});

test('a signed box reads -1,5, -1.5 and a Unicode minus', () => {
  assert.equal(parseDecimalInput('-1,5'), -1.5);
  assert.equal(parseDecimalInput('-1.5'), -1.5);
  assert.equal(parseDecimalInput('−1.5'), -1.5);
  assert.equal(parseDecimalInput('-'), null);
});

test('-1,5 saves as -1.5 for T-score and is refused for an unsigned box', () => {
  assert.equal(clinicalFieldProblem('dexa', 'tScore', '-1,5'), null);
  assert.equal(clinicalFieldProblem('dexa', 'zScore', '−1.5'), null);
  const payload = clinicalPayload('dexa', { scannedOn: '2026-01-02', pctFat: '20', tScore: '-1,5' }) as Record<string, unknown>;
  assert.equal(payload.tScore, -1.5);
  assert.match(clinicalFieldProblem('dexa', 'totalBmd', '-1,5') ?? '', /must be/);
});

test('only T-score and Z-score are marked signed, and the screen draws the key from the flag', async () => {
  const signed = Object.values(clinicalFields.dexa).flat().concat(Object.values(clinicalFields.rmr).flat())
    .filter((f) => f.signed).map((f) => f.key);
  assert.deepEqual(signed, ['tScore', 'zScore']);
  const src = await readFile(new URL('../src/features/health/screens/ClinicalScreen.tsx', import.meta.url), 'utf8');
  assert.match(src, /field\.signed && !field\.text/);
  assert.match(src, /Make negative/);
  assert.match(src, /Make positive/);
});
