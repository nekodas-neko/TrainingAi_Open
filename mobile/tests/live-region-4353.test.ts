import assert from 'node:assert/strict';
import test from 'node:test';
import { fieldMessageLiveRegion, textLiveRegion } from '../src/shared/ui/live-region.ts';

// #4353 item 4: red error sentences are announced; a caller's own choice still wins.
test('danger text is a polite live region by default', () => {
  assert.equal(textLiveRegion('danger', undefined), 'polite');
});

test('other tones are not live regions', () => {
  for (const tone of ['text', 'muted', 'brand', undefined]) assert.equal(textLiveRegion(tone, undefined), undefined);
});

test("a caller's own live region wins over the default, 'none' included", () => {
  assert.equal(textLiveRegion('danger', 'assertive'), 'assertive');
  assert.equal(textLiveRegion('danger', 'none'), 'none');
  assert.equal(textLiveRegion('muted', 'polite'), 'polite');
});

test("a field's error line is live, its hint is not", () => {
  assert.equal(fieldMessageLiveRegion(true), 'polite');
  assert.equal(fieldMessageLiveRegion(false), undefined);
});
