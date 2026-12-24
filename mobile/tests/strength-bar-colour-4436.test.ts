// #4436: the Estimated 1RM bars take theme tokens, so the light theme keeps them readable.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeBarMetric } from '@trainingai/shared/health/strength-progress';
import { strengthBarColor } from '../src/features/health/progressPresentation.ts';
import { createTheme } from '../src/shared/theme/theme.ts';
import { blendHex } from '../src/shared/theme/accent-heading.ts';
import { palettes, type Brand } from '../src/shared/theme/palettes.ts';

const brands = Object.keys(palettes) as Brand[];

function luminance(hex: string) {
  const n = parseInt(hex.slice(1, 7), 16);
  const [r, g, b] = [16, 8, 0].map((shift) => {
    const v = ((n >> shift) & 255) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const lift = {
  estimated1rm: 100,
  previousEstimated1rm: 100,
  personalRecord1rm: 100,
  weight: 80,
  exerciseType: 'weighted' as const,
  lastReps: null,
  maxReps: null,
};
// Steady and below the best (purple), steady at the best (gold).
const purple = computeBarMetric({ ...lift, estimated1rm: 80, previousEstimated1rm: 80 }, 'latest')!.color;
const gold = computeBarMetric(lift, 'latest')!.color;

test('no strength bar is drawn in a raw shared hex in the light theme', () => {
  for (const brand of brands) {
    const light = createTheme('light', brand);
    assert.equal(strengthBarColor(purple, light), light.progress.strength);
    assert.equal(strengthBarColor(gold, light), light.progress.strengthBest);
    assert.notEqual(strengthBarColor(purple, light), purple);
    assert.notEqual(strengthBarColor(gold, light), gold);
  }
});

test('dark keeps the colours it had', () => {
  for (const brand of brands) {
    const dark = createTheme('dark', brand);
    assert.equal(strengthBarColor(purple, dark), '#bf5fff');
    assert.equal(strengthBarColor(gold, dark), '#fbbf24');
  }
});

test('light bars reach 3:1 on the Progress card background', () => {
  for (const brand of brands) {
    const light = createTheme('light', brand);
    // The card is the raised colour under a 135-degree wash of the accent, 30% at the top left to
    // 12% at the bottom right. The bars sit right of centre, about 20%; the unfilled part of a bar
    // is the raised colour itself.
    const washed = blendHex(light.progress.strength, light.colors.raised, 0.2);
    for (const card of [washed, light.colors.raised]) {
      for (const color of [purple, gold]) {
        assert.ok(contrast(strengthBarColor(color, light), card) >= 3, `${brand} ${color} on ${card}`);
      }
    }
  }
});

test('green and red bands still map to the theme status colours', () => {
  const light = createTheme('light', 'green');
  assert.equal(strengthBarColor('var(--accent-green)', light), light.status.success);
  assert.equal(strengthBarColor('var(--destructive)', light), light.status.danger);
});

// #4441 item 1: the light Gold, measured against the bar's own track.
test('the light gold bar is the light Gold and reads on its track', () => {
  for (const brand of brands) {
    const light = createTheme('light', brand);
    assert.equal(strengthBarColor(gold, light), '#8f6b00');
    assert.ok(contrast('#8f6b00', light.colors.raised) >= 3, `${brand}: ${contrast('#8f6b00', light.colors.raised).toFixed(2)}`);
  }
});
