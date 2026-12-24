// #4436 item 10: the Strength Trend chart names its lift and unit, the page dots are not 24 dp
// targets for TalkBack, and the muscle figure says what card it is on.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { strengthChartAccessibility } from '../src/features/progress/strength-view.ts';
import { lineChartSpokenLabel } from '../src/shared/ui/chart-spoken.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the chart label carries the lift name and the unit of each reading', () => {
  assert.deepEqual(strengthChartAccessibility('Bench Press', 'weighted', 'kg'), {
    label: 'Bench Press, Estimated 1RM',
    unit: 'kg',
  });
  assert.equal(strengthChartAccessibility('Squat', 'weighted', 'lb').unit, 'lb');
  assert.deepEqual(strengthChartAccessibility('Pull Up', 'bodyweight', 'kg'), {
    label: 'Pull Up, Rep Max',
    unit: 'reps',
  });
  const { label, unit } = strengthChartAccessibility('Bench Press', 'weighted', 'kg');
  assert.match(lineChartSpokenLabel(label, [{ label: '2026-11-01', value: 80 }], unit), /Bench Press.*80 kg/);
});

test('the Strength Trend dots are hidden from TalkBack because the arrows are the control', () => {
  assert.match(read('features/progress/StrengthScreen.tsx'), /<PageDots[\s\S]*?\bdecorative\b/);
  const dots = read('shared/ui/PageDots.tsx');
  assert.match(dots, /importantForAccessibility=\{decorative \? 'no-hide-descendants' : 'auto'\}/);
  assert.match(dots, /accessibilityElementsHidden=\{decorative\}/);
});

test('the muscle figure takes a label and the weekly card is not called "Session muscles"', () => {
  assert.match(read('shared/ui/MuscleMap.tsx'), /label = 'Session muscles'/);
  assert.match(read('shared/ui/MuscleMap.tsx'), /accessibilityLabel=\{`\$\{label\}: /);
  assert.match(read('features/health/components/MuscleVolumeFigure.tsx'), /<MuscleMap[^>]*label=\{`Muscles trained \$\{when\}`\}/);
});

test('a muscle tonnage sparkline reads its unit', () => {
  const figure = read('features/health/components/MuscleVolumeFigure.tsx');
  assert.match(figure, /weekly tonnage, last 6 weeks[\s\S]*?unit="kg"/);
});

test('with the dots hidden, each arrow says which exercise of how many is showing', () => {
  const screen = read('features/progress/StrengthScreen.tsx');
  assert.match(screen, /label=\{`Previous exercise, showing \$\{currentIndex \+ 1\} of \$\{exercises\.length\}`\}/);
  assert.match(screen, /label=\{`Next exercise, showing \$\{currentIndex \+ 1\} of \$\{exercises\.length\}`\}/);
});

// #4441 item 2.
test('above 12 lifts the position is written where the dots were, and TalkBack hears it', () => {
  const screen = read('features/progress/StrengthScreen.tsx');
  assert.match(screen, /const MAX_DOTS = 12;/);
  assert.match(screen, /exercises\.length > MAX_DOTS \?[\s\S]*?accessibilityLabel=\{`Lift \$\{currentIndex \+ 1\} of \$\{exercises\.length\}`\}[\s\S]*?\{currentIndex \+ 1\} of \{exercises\.length\}[\s\S]*?<PageDots/);
});
