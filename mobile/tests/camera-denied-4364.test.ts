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
