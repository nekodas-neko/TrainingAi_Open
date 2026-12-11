import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { scannerPrompt } from '../src/integrations/nutrition/camera-permission.ts';

// #4364 item 1: after "Don't ask again" the scanner offers Open settings, not a button that does nothing.

test('a camera that cannot be asked again offers Open settings and says why', () => {
  const prompt = scannerPrompt({ granted: false, canAskAgain: false });
  assert.equal(prompt.button, 'Open settings');
  assert.match(prompt.message ?? '', /camera is off/i);
});

test('a camera that can still be asked for keeps the allow button', () => {
  assert.equal(scannerPrompt({ granted: false, canAskAgain: true }).button, 'Allow camera access');
  assert.equal(scannerPrompt(null).button, 'Allow camera access');
});

test('the scanner opens settings through Linking', () => {
  const src = readFileSync(new URL('../src/integrations/nutrition/BarcodeScanner.tsx', import.meta.url), 'utf8');
  assert.match(src, /Linking\.openSettings\(\)/);
  assert.match(src, /scannerPrompt\(permission\)/);
});

// #4364 item 2: a denied camera is a typed error shown with Open settings; no developer wording reaches a person.
import { CameraDeniedError, PHOTO_FAILED } from '../src/integrations/nutrition/camera-permission.ts';
import { readdirSync } from 'node:fs';

test('a denied camera throws a typed error that says what to do', () => {
  const blocked = new CameraDeniedError(false);
  assert.ok(blocked instanceof Error);
  assert.equal(blocked.canAskAgain, false);
  assert.match(blocked.message, /settings/);
  assert.match(new CameraDeniedError(true).message, /allow it/);
  const photo = readFileSync(new URL('../src/integrations/nutrition/photo.ts', import.meta.url), 'utf8');
  assert.match(photo, /new CameraDeniedError\(/);
  assert.doesNotMatch(photo, /Camera access was not granted/);
});

test('the Log Food sheet offers Open settings for it', () => {
  const src = readFileSync(new URL('../src/features/nutrition/components/FoodLogger.tsx', import.meta.url), 'utf8');
  assert.match(src, /instanceof CameraDeniedError/);
  assert.match(src, /<OpenSettingsButton \/>/); // the button is a shared component (#4372)
});

test('no nutrition message mentions a development build', () => {
  assert.doesNotMatch(PHOTO_FAILED, /development build/i);
  const dirs = ['features/nutrition/components', 'integrations/nutrition'];
  for (const dir of dirs) {
    for (const file of readdirSync(new URL(`../src/${dir}/`, import.meta.url))) {
      const text = readFileSync(new URL(`../src/${dir}/${file}`, import.meta.url), 'utf8');
      assert.doesNotMatch(text, /development build/i, `${dir}/${file}`);
    }
  }
});
