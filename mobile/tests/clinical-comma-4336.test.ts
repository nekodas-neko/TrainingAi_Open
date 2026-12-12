import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clinicalFieldProblem,
  requiredFieldValid,
} from '../src/features/health/data/clinical-ranges';

// #4336 (12 Dec): "12,5" in Total body fat left Save grey because the gate read Number("12,5").
test('the required DEXA box takes a comma and a point', () => {
  assert.equal(requiredFieldValid('dexa', '12,5'), true);
  assert.equal(requiredFieldValid('dexa', '12.5'), true);
});

test('the required box takes a plain number and refuses "1,500", empty, half-typed and out-of-range text', () => {
  assert.equal(requiredFieldValid('rmr', '1,500'), false);
  assert.equal(requiredFieldValid('rmr', '1500'), true);
  assert.equal(requiredFieldValid('dexa', ''), false);
  assert.equal(requiredFieldValid('dexa', '  '), false);
  assert.equal(requiredFieldValid('dexa', '12,'), false);
  assert.equal(requiredFieldValid('dexa', '120'), false);
});

test('every numeric clinical field reads a comma the same way', () => {
  assert.equal(clinicalFieldProblem('dexa', 'pctFat', '12,5'), null);
  assert.equal(clinicalFieldProblem('dexa', 'pctFat', '12.5'), null);
  assert.equal(clinicalFieldProblem('dexa', 'pctFat', ''), null);
  assert.match(clinicalFieldProblem('rmr', 'rmrKcal', '1,500') ?? '', /must be/);
  assert.equal(clinicalFieldProblem('rmr', 'ffmKgAtTest', '55,5'), null);
});
