// #5347: the picture-in-picture card's state word and clock line wrap; neither ends in an ellipsis.
// The card is drawn in Kotlin and nothing here runs Android, so this reads the two views' settings;
// the paused line's text is pinned in PipCardTest.kt.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const view = readFileSync(
  new URL('../modules/picture-in-picture/android/src/main/java/expo/modules/pictureinpicture/PipWindowView.kt', import.meta.url),
  'utf8',
);
/** One view's declaration, up to the next one. */
const declared = (name: string) => {
  const from = view.indexOf(`private val ${name} = text(`);
  assert.ok(from >= 0, name);
  return view.slice(from, view.indexOf('private val ', from + 1));
};

for (const name of ['stateWord', 'clockLabel']) {
  test(`${name} is not held to one line`, () => {
    assert.doesNotMatch(declared(name), /maxLines|ellipsize|isSingleLine/);
  });
}
