// #4394 row 2: the Estimated 1RM rows say "Best", the switch says what it changes, one key names the colours.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { STRENGTH_BAR_WIDTH, strengthBarKey, strengthBarState } from '../src/features/health/progressPresentation.ts';
import { sizes, spacing, statusColors } from '../src/shared/theme/tokens.ts';

const panel = readFileSync(new URL('../src/features/health/components/ProgressPanel.tsx', import.meta.url), 'utf8');
const theme = { progress: { strength: '#purple', strengthBest: '#gold' }, status: statusColors.dark };

test('the key names four colours, each the one the bars are drawn in', () => {
  assert.deepEqual(strengthBarKey(theme), [
    { label: 'Up', color: statusColors.dark.success },
    { label: 'Level', color: '#purple' },
    { label: 'Down', color: statusColors.dark.danger },
    { label: 'At your best', color: '#gold' },
  ]);
});

test('a bar says its colour in words, best winning over the trend', () => {
  assert.equal(strengthBarState({ color: '#fbbf24', trend: 'up' }), 'At your best');
  assert.equal(strengthBarState({ color: '#bf5fff', trend: 'same' }), 'Level');
  assert.equal(strengthBarState({ color: '#bf5fff', trend: null }), 'Level');
  assert.equal(strengthBarState({ color: 'x', trend: 'down' }), 'Down');
});

test('the card draws the label, both options, "Best" and the one key', () => {
  assert.match(panel, /Bar shows\s*<\/AppText>/);
  assert.match(panel, /'Last set', value: 'working'[\s\S]*?'Latest 1RM', value: 'latest'/);
  assert.match(panel, /Best\{' '\}/);
  assert.equal((panel.match(/<Legend decorative items=\{strengthBarKey\(theme\)\} \/>/g) ?? []).length, 1);
  assert.match(panel, /accessibilityLabel=\{state\}/);
});

test('the lift name keeps the width it had before "Best": the bar and the number take no more', () => {
  const column = panel.match(/width: theme\.sizes\.(\w+) \+ theme\.spacing\.(\w+), alignItems: 'flex-end'/)!;
  const number = sizes[column[1] as keyof typeof sizes] + spacing[column[2] as keyof typeof spacing];
  // Before: a 112 bar beside a touchTarget + lg number column.
  assert.equal(STRENGTH_BAR_WIDTH + (number as number), 112 + sizes.touchTarget + spacing.lg);
});
