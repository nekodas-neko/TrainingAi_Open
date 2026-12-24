import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_TEXT_SCALE, textScale } from '../src/shared/theme/text-scale';
import { DATA_TEXT, DATA_TEXT_FLOOR, floorDataText, sizes, typography } from '../src/shared/theme/tokens';

// #4349 choice 6: small text that carries data is at least 11 sp as drawn on the phone, after the
// app's own text scale.
test('every data label draws at 11 sp or more at any system font size', () => {
  for (const system of [0.85, 0.9, 1, 1.15, MAX_TEXT_SCALE, 2]) {
    const scale = textScale(system);
    const floored = floorDataText(typography, scale);
    for (const variant of DATA_TEXT) {
      assert.ok(floored[variant].fontSize! * scale >= DATA_TEXT_FLOOR, `${variant} at ${system}`);
      assert.ok(floored[variant].lineHeight! >= typography[variant].lineHeight!, `${variant} line`);
    }
  }
});

test('the chart key, unit and key-and-value tokens are among them', () => {
  for (const variant of ['micro', 'caption', 'statUnit', 'statLabel', 'axisTick', 'gaugeLabel', 'factorLabel']) {
    assert.ok((DATA_TEXT as readonly string[]).includes(variant), variant);
  }
});

test('eyebrows, tab names and prose keep their size', () => {
  const floored = floorDataText(typography, 0.9);
  for (const variant of ['eyebrow', 'tab', 'calendarWeekday', 'explainerBody', 'explainerLabel', 'body'] as const) {
    assert.deepEqual(floored[variant], typography[variant], variant);
  }
});

test('a token already big enough is untouched', () => {
  assert.equal(floorDataText(typography, 1.3).micro, typography.micro);
});

test('the strength bar’s labels still fit their row', () => {
  for (const scale of [0.9, MAX_TEXT_SCALE]) {
    const marker = floorDataText(typography, scale).strengthMarker;
    assert.ok(marker.lineHeight! * scale <= sizes.strengthMarkerRow + 0.1, String(scale));
  }
});

test('the theme every screen reads is the floored one', () => {
  const provider = readFileSync(new URL('../src/shared/theme/ThemeProvider.tsx', import.meta.url), 'utf8');
  assert.match(provider, /typography: floorDataText\(made\.typography, textScale\(fontScale\)\)/);
});
