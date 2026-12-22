import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4572 item 1. `numbers-and-punctuation` is iOS-only; Android opened the letter keyboard for every
// stepper that was not a plain whole count. A box that never takes a minus now gets a numeric pad,
// and a box whose range reaches below zero keeps a minus key on both platforms.
const component = here('../../src/shared/ui/NumericStepper.tsx');
const stubs = here('./numeric-stepper-stubs.ts');
const dom = await loadDom([
  {
    from: component,
    to: stubs,
    specifiers: [
      './Stack',
      './AppText',
      './AppButton',
      './IconButton',
      './TextField',
      '../../integrations/feedback/haptics',
      '../theme/ThemeProvider',
    ],
  },
]);
const { NumericStepper } = await import(component);
const { numericKeyboard } = await import('../src/shared/numeric-keyboard.ts');
const { Platform } = createRequire(import.meta.url)('react-native-web');
const { clinicalFields } = await import('../src/features/health/data/clinical-fields.ts');

async function keyboard(os: string, props: Record<string, unknown>, inline = false) {
  Platform.OS = os;
  await dom.act(async () =>
    dom.root.render(dom.h(NumericStepper, { label: 'Value', value: '1', max: 100, onChange() {}, inline, ...props })),
  );
  return document.querySelector('input')!.getAttribute('data-keyboard');
}

for (const os of ['ios', 'android']) {
  test(`${os}: a whole count gets the number pad`, async () => {
    assert.equal(await keyboard(os, {}), 'number-pad');
  });
  test(`${os}: a stepped or offset box that is never negative gets the decimal pad`, async () => {
    assert.equal(await keyboard(os, { step: 5, min: 30 }), 'decimal-pad');
    assert.equal(await keyboard(os, { step: 0.5, min: 0.25 }), 'decimal-pad');
    assert.equal(await keyboard(os, { min: 1 }), 'decimal-pad');
  });
  test(`${os}: the inline stepper keeps the number pad`, async () => {
    assert.equal(await keyboard(os, { min: 1 }, true), 'number-pad');
  });
}

test('a range below zero keeps a minus key: iOS punctuation pad, Android signed numeric', async () => {
  assert.equal(await keyboard('ios', { step: 1.25, min: -100 }), 'numbers-and-punctuation');
  assert.equal(await keyboard('android', { step: 1.25, min: -100 }), 'numeric');
});

test('no keyboard the component picks is the iOS-only one on Android', async () => {
  for (const props of [{}, { step: 5, min: 30 }, { min: -100 }]) {
    assert.notEqual(await keyboard('android', props), 'numbers-and-punctuation');
  }
});

test('clinical fields: signed only for T and Z score, whole for the integer fields', () => {
  const all = Object.values(clinicalFields).flatMap((groups) => Object.values(groups).flat());
  const signed = all.filter((f) => f.signed).map((f) => f.key);
  assert.deepEqual(signed.sort(), ['tScore', 'zScore']);
  const whole = all.filter((f) => f.whole).map((f) => f.key);
  assert.deepEqual(whole.sort(), ['ageYears', 'pctFatAgeMatched', 'pctFatYoungNormal', 'rmrKcal']);
  Platform.OS = 'android';
  for (const f of all.filter((f) => !f.text)) {
    const kb = numericKeyboard(f);
    assert.notEqual(kb, 'numbers-and-punctuation');
    assert.equal(kb, f.signed ? 'numeric' : f.whole ? 'number-pad' : 'decimal-pad');
  }
});

test('the clinical screen asks the helper, not a fixed type', async () => {
  const src = await readFile(new URL('../src/features/health/screens/ClinicalScreen.tsx', import.meta.url), 'utf8');
  assert.match(src, /numericKeyboard\(field\)/);
  assert.doesNotMatch(src, /numbers-and-punctuation/);
});
