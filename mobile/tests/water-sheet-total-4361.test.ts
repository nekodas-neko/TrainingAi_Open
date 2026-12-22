import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { waterTodayLine } from '../src/features/health/data/water-entry.ts';

// #4361 item 3: the water sheet shows today's total, read the way the Water tile reads it.

test('the sheet line is the tile total in the tile’s words', () => {
  assert.equal(waterTodayLine(750), 'Today so far: 750 ml');
  assert.equal(waterTodayLine(null), 'Today so far: none yet');
  assert.equal(waterTodayLine(0), 'Today so far: none yet');
});

test('the sheet reads the same body total as the tile and no longer repeats its title', () => {
  const sheet = readFileSync(new URL('../src/features/health/components/MetricLogSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /waterTodayLine\(health\.body\?\.today\?\.waterMl\)/);
  assert.doesNotMatch(sheet, /title="Add water"/);
});

test('the sheet keeps a failed apply’s own message and numbers its saves at module level', () => {
  const sheet = readFileSync(new URL('../src/features/health/components/MetricLogSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /if \(applyError\) throw applyError/);
  assert.match(sheet, /^let waterLogs = 0;/m);
  assert.doesNotMatch(sheet, /useRef/);
});
