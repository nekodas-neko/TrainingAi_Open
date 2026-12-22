import assert from 'node:assert/strict';
import test from 'node:test';
import { pickerOptionRow, pickerSpokenLabel } from '../src/shared/ui/picker-spoken.ts';

// #4353 item 1: a picker speaks its value, and the chosen option is a state, not "check mark".
test('a picker is spoken as its name, then its value', () => {
  assert.equal(pickerSpokenLabel('Fitness goal', 'Not set'), 'Fitness goal: Not set');
  assert.equal(pickerSpokenLabel('Fitness goal', undefined), 'Fitness goal: Choose');
});

test('the chosen option is spoken without the tick and is marked checked', () => {
  const chosen = pickerOptionRow({ label: 'Strength', value: 'strength' }, 'strength');
  assert.equal(chosen.spokenLabel, 'Strength');
  assert.equal(chosen.checked, true);
  assert.equal(chosen.title, 'Strength ✓');
  const other = pickerOptionRow({ label: 'Endurance', value: 'endurance' }, 'strength');
  assert.deepEqual(other, { title: 'Endurance', spokenLabel: 'Endurance', checked: false });
});

test('an option with a subtitle still speaks it', () => {
  const row = pickerOptionRow({ label: 'Strength', value: 's', subtitle: 'Heavy and low reps' }, 'x');
  assert.equal(row.spokenLabel, 'Strength, Heavy and low reps');
});
