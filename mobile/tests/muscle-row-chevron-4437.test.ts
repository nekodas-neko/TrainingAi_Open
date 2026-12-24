// #4437 2: every Muscle Volume row opens a trend, so every row carries the app's disclosure chevron.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const figure = readFileSync(new URL('../src/features/health/components/MuscleVolumeFigure.tsx', import.meta.url), 'utf8');

test('the chevron is inside the row that opens, and turns with it', () => {
  const row = figure.slice(figure.indexOf('<TouchSurface'), figure.indexOf('</TouchSurface>'));
  assert.match(row, /onPress=\{\(\) => setExpanded\(/);
  assert.equal((row.match(/<DisclosureIcon expanded=\{expanded === row\.muscle\} \/>/g) ?? []).length, 1);
  assert.match(row, /accessibilityState=\{\{ expanded: expanded === row\.muscle \}\}/);
});
