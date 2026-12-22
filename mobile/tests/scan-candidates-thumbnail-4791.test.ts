import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidatesForDraft } from '../src/features/nutrition/data/scan-response.ts';
import { scanSchema } from '../src/features/nutrition/data/models.ts';

// #4791 item 1.2: a photo with several candidates saved the thumbnail once per candidate.
const thumbnail = 'data:image/jpeg;base64,' + 'A'.repeat(10_000);
const scan = (name: string, extra: object = {}) =>
  scanSchema.parse({ name, servingSizeG: 100, calories: 100, proteinG: 1, carbsG: 1, fatG: 1, ...extra });
const scans = ['One', 'Two', 'Three', 'Four', 'Five'].map((n) => scan(n));

test('five candidates share the one thumbnail the draft holds', () => {
  const draft = { imageDataUri: thumbnail, scanCandidates: candidatesForDraft(scans, thumbnail) };
  const bytes = JSON.stringify(draft).length;
  // Before: the thumbnail was copied onto every candidate, about six copies in the draft.
  const before = JSON.stringify({
    imageDataUri: thumbnail,
    scanCandidates: scans.map((s) => ({ ...s, imageDataUri: thumbnail })),
  }).length;
  assert.ok(before > 5 * thumbnail.length, `before is ${before} bytes`);
  assert.ok(bytes < 1.1 * thumbnail.length, `after is ${bytes} bytes`);
});

test('a candidate chosen later still ends with the thumbnail', () => {
  const [first] = candidatesForDraft(scans, thumbnail);
  // review(): thumbnail ?? scan.imageDataUri ?? d.imageDataUri, with no thumbnail passed.
  assert.equal(first.imageDataUri ?? thumbnail, thumbnail);
});

test('without a thumbnail the scans keep their own picture', () => {
  const own = [scan('A', { imageDataUri: 'data:image/png;base64,QQ==' })];
  assert.equal(candidatesForDraft(own, null)[0].imageDataUri, 'data:image/png;base64,QQ==');
});
