// #5115: the app is spelled "TrainingAi", in notification titles and on a shared record. The gallery album
// keeps its old folder name so saved pictures stay in one album.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('notification titles and the share tag spell the name as the screens do', () => {
  for (const path of [
    'src/features/activities/data/background-recording.ts',
    'src/features/devices/strap/workout-hold.ts',
    'src/features/workouts/logging/summary.ts',
    'modules/activity-service/android/src/main/java/expo/modules/activityservice/ActivityForegroundService.kt',
  ]) {
    assert.match(read(path), /TrainingAi/);
    assert.doesNotMatch(read(path), /TrainingAI/, path);
  }
});

test('the gallery album keeps its folder name', () => {
  assert.match(read('modules/media-save/android/src/main/java/expo/modules/mediasave/MediaSaveModule.kt'), /albumDir = "TrainingAI"/);
});
