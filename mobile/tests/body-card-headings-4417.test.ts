// #4417 row 4: every card on the Body tab sits under the heading it belongs to.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderBodyPanel, world } from './fixtures/body-panel-4417.ts';

test('the headings and their cards, in order', async () => {
  world.noSource = false;
  // Lines that are a card's own caption are not part of the order.
  const lines = (await renderBodyPanel()).filter((line) => line !== 'From cardio today' && line !== 'Today');
  assert.deepEqual(lines, [
    '# Training', 'Muscle status', 'Plan progress',
    '# Body', 'Body weight', 'Weight trend', 'Body fat', 'Lean mass', 'Scale composition', 'BMI',
    '# Sleep', 'Sleep', 'Sleep vs performance',
    '# Heart & recovery', 'Heart tiles', 'Heart rate today', 'HRV baseline', 'Training load',
    'Time in zones', 'HR recovery profile',
    '# Activity', 'Energy balance', 'Active burn', 'Steps', 'Distance',
    '# Intake', 'Water', 'Protein per kg',
    '# Devices', 'Ring', 'Connected devices',
  ]);
});
