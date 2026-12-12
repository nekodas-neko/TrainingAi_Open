// #4497. Eaten comes from this phone's own food store whenever it holds logs or unsynced edits, so a food
// the person just logged shows at once whichever copy of the day's answer is held: the server's answer is
// only the fallback for a device with no logs. The budget comes from the held (good) copy.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordedIntake } from '../src/features/nutrition/data/recorded-intake.ts';

const held = { intakeKcal: 500, loggedIntakeKcal: 500, budgetKcal: 2200, remainingKcal: 1700, expenditureKcal: 2300 };

test('food logged after the held copy shows at once from the local store', () => {
  const r = recordedIntake({ calories: 800, hasLogs: true, pending: false, allSkipped: false, balance: held });
  assert.equal(r.intake, 800);
});

test('a food still waiting to upload is subtracted from the held budget, not read from the answer', () => {
  const r = recordedIntake({ calories: 800, hasLogs: true, pending: true, allSkipped: false, balance: held });
  assert.equal(r.intake, 800);
  assert.equal(r.remaining, 1400);
});

test('with no logs on the phone, eaten is the held good copy, never the lesser answer', () => {
  const r = recordedIntake({ calories: null, hasLogs: false, pending: false, allSkipped: false, balance: held });
  assert.equal(r.intake, 500);
  assert.equal(r.remaining, 1700);
});
