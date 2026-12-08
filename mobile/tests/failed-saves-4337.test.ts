import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { attemptWrite } from '../src/shared/attempt-write';

// #4337: three settings controls and the guided activity fired a store write and ignored the result.
test('a refused write gives a notice and never rejects', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  assert.equal(await attemptWrite(async () => {}, 'Could not save.'), null);
  const asyncRefusal = await attemptWrite(
    () => Promise.reject(new Error('Check your account before saving.')),
    'Could not save your Home section.',
  );
  assert.match(asyncRefusal ?? '', /^Could not save your Home section\./);
  const syncRefusal = await attemptWrite(() => {
    throw new Error('bad settings');
  }, 'Could not save your weather settings.');
  assert.match(syncRefusal ?? '', /^Could not save your weather settings\./);
  await new Promise((done) => setImmediate(done));
  process.off('unhandledRejection', onUnhandled);
  assert.deepEqual(unhandled, []);
});

const src = (path: string) => readFile(resolve(import.meta.dirname, '..', 'src', path), 'utf8');

test('the weather switch and unit, Home Show, and guided-activity saves report a refusal', async () => {
  const weather = await src('features/weather/components/WeatherSettings.tsx');
  const home = await src('features/home/components/HomeSection.tsx');
  const guided = await src('features/activities/screens/GuidedActivityScreen.tsx');
  assert.doesNotMatch(weather, /void store\.configure\(/);
  assert.doesNotMatch(home, /void home\.store\?\.savePreferences\(/);
  assert.doesNotMatch(guided, /\.catch\(\(\) => \{\}\)/);
  for (const file of [weather, home, guided]) assert.match(file, /attemptWrite\(/);
});
