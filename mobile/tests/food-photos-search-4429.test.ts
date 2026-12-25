import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foodPhotoVersion } from '@trainingai/shared/nutrition/food-photo';
import { fillPhotos, holdsAPhoto } from '../src/features/nutrition/data/food-photos.ts';

// #4429: the phone keeps months of days, each row with its own copy of the picture, and the search
// runs on the thread that draws. It reads only as far as it has to.
const picture = 'data:image/jpeg;base64,QUJD';

function held() {
  let read = 0;
  const day = () => [
    {
      foodItem: {
        id: 'f1',
        get imageDataUri() {
          read++;
          return picture;
        },
      },
    },
  ];
  const days = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`d${i}`, day()]));
  const state = (foods: object[]) => ({ data: { days, foods, meals: [] }, operations: [] }) as never;
  return { state, read: () => read };
}

test('one picture is enough to ask for the short answer', () => {
  const t = held();
  assert.equal(holdsAPhoto(t.state([])), true);
  assert.equal(t.read(), 1);
});

test('a food found in the library sends the search into no saved day', async () => {
  const t = held();
  const answer = [{ foodItem: { id: 'f1', photoVersion: foodPhotoVersion(picture) } }];
  const filled = await fillPhotos(
    'logs',
    answer,
    t.state([{ id: 'f1', imageDataUri: picture }]),
    new Map(),
    async () => assert.fail('nothing to read'),
  );
  assert.deepEqual(filled, [{ foodItem: { id: 'f1', imageDataUri: picture } }]);
  assert.equal(t.read(), 0);
});
