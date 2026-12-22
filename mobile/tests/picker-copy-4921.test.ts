// #4921 item 1: one check decides whether a file is the system picker's own cache copy.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isPickerCopy } from '../src/integrations/picker-copy.ts';
import { pickClip } from '../src/integrations/pose-landmarker/pick-clip.ts';

const DIR = 'file:///cache/ImagePicker/';

test('a real copy directly under the picker folder passes, with or without a trailing slash on the folder', () => {
  assert.equal(isPickerCopy('file:///cache/ImagePicker/a1b2.mp4', DIR), true);
  assert.equal(isPickerCopy('file:///cache/ImagePicker/a1b2.mp4', 'file:///cache/ImagePicker'), true);
  assert.equal(isPickerCopy('file:///cache/ImagePicker/my%20clip.mp4', DIR), true);
});

test('dot-segments, plain or percent-encoded, are refused', () => {
  for (const uri of [
    'file:///cache/ImagePicker/..',
    'file:///cache/ImagePicker/../secret.db',
    'file:///cache/ImagePicker/%2e%2e',
    'file:///cache/ImagePicker/%2E%2E/secret.db',
    'file:///cache/ImagePicker/%252e%252e',
    'file:///cache/ImagePicker/.',
    'file:///cache/ImagePicker/%2e',
    'file:///cache/ImagePicker/sub/a.mp4',
    'file:///cache/ImagePicker/..%2fsecret.db',
    'file:///cache/ImagePicker/a.mp4?x=1',
  ]) {
    assert.equal(isPickerCopy(uri, DIR), false, uri);
  }
});

test('the folder itself, a sibling with the same prefix, an empty name and no folder are refused', () => {
  assert.equal(isPickerCopy('file:///cache/ImagePicker/', DIR), false);
  assert.equal(isPickerCopy('file:///cache/ImagePicker', DIR), false);
  assert.equal(isPickerCopy('file:///cache/ImagePicker2/a.mp4', DIR), false);
  assert.equal(isPickerCopy('file:///cache/ImagePickerX/a.mp4', 'file:///cache/ImagePicker'), false);
  assert.equal(isPickerCopy('file:///cache/ImagePicker/%20', DIR), false);
  assert.equal(isPickerCopy('content://media/external/video/7', DIR), false);
  assert.equal(isPickerCopy('file:///cache/ImagePicker/a.mp4', null), false);
  assert.equal(isPickerCopy('', DIR), false);
});

test('discard deletes nothing for a refused path', async () => {
  const deleted: string[] = [];
  for (const uri of ['file:///cache/ImagePicker/..', 'file:///cache/ImagePicker/%2e%2e', 'file:///cache/ImagePicker/', 'file:///cache/ImagePicker2/a.mp4', 'file:///cache/ImagePicker/']) {
    const clip = await pickClip({
      launch: async () => ({ canceled: false, assets: [{ uri }] }),
      pickerCacheDir: () => DIR,
      deleteFile: (u) => void deleted.push(u),
    });
    clip?.discard();
  }
  assert.deepEqual(deleted, []);
});

test('the nutrition photo module uses the same helper rather than its own prefix test', () => {
  const source = readFileSync(new URL('../src/integrations/nutrition/photo.ts', import.meta.url), 'utf8');
  assert.match(source, /isPickerCopy\(asset\.uri/);
  assert.doesNotMatch(source, /asset\.uri\.startsWith/);
});
