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
  assert.match(guided, /attemptWrite\(/);
  assert.match(weather + home, /(saveWeatherSetting|showHiddenSection)\(/);
});

// Behaviour: the control is pressed against a store whose write rejects.
import { saveWeatherSetting, refreshWeather } from '../src/features/weather/data/settings-write';
import { showHiddenSection } from '../src/features/home/data/hidden-section';
import { saveGuidedChange } from '../src/features/activities/data/guided-write';

async function withNoUnhandled(run: () => Promise<void>) {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    await run();
    await new Promise((done) => setImmediate(done));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.deepEqual(unhandled, []);
}

test('weather switch and unit: a refused write shows the notice and the stored value stays', async () => {
  await withNoUnhandled(async () => {
    const stored = { enabled: false, unit: 'c' };
    const store = {
      configure: async (_patch: Partial<typeof stored>) => {
        throw new Error('disk full');
      },
      retry: async () => {
        throw new Error('offline');
      },
    };
    let notice: string | null = null;
    await saveWeatherSetting(store, { enabled: true }, (n) => (notice = n));
    assert.match(notice ?? '', /^Could not save your weather settings\./);
    assert.deepEqual(stored, { enabled: false, unit: 'c' });
    await saveWeatherSetting(store, { unit: 'f' }, (n) => (notice = n));
    assert.match(notice ?? '', /weather settings/);
    await refreshWeather(store, (n) => (notice = n));
    assert.match(notice ?? '', /^Could not refresh the weather\./);
    // a screen that has gone away is not written to
    notice = 'unchanged';
    await saveWeatherSetting(store, { enabled: true }, (n) => (notice = n), () => false);
    assert.equal(notice, 'unchanged');
  });
});

test('weather: a write that stores clears the earlier notice', async () => {
  let notice: string | null = 'old';
  await saveWeatherSetting({ configure: async () => {}, retry: async () => {} }, {}, (n) => (notice = n));
  assert.equal(notice, null);
});

test('Home "Show section": a refused write shows the notice and the section stays hidden', async () => {
  await withNoUnhandled(async () => {
    const preferences = { homeHiddenSections: ['sleep', 'water'] };
    const store = {
      savePreferences: async (_patch: { homeHiddenSections: string[] }) => {
        throw new Error('write refused');
      },
    };
    let notice: string | null = null;
    await showHiddenSection(store, preferences.homeHiddenSections, 'sleep', (n) => (notice = n));
    assert.match(notice ?? '', /^Could not show this section on this phone\./);
    assert.deepEqual(preferences.homeHiddenSections, ['sleep', 'water']);
    // a store that stores is sent the list without the section
    let sent: string[] | null = null;
    await showHiddenSection(
      { savePreferences: async (p) => void (sent = p.homeHiddenSections) },
      preferences.homeHiddenSections,
      'sleep',
      (n) => (notice = n),
    );
    assert.deepEqual(sent, ['water']);
    assert.equal(notice, null);
  });
});

test('guided activity: a refused per-keystroke save shows the notice, and a later save clears it', async () => {
  await withNoUnhandled(async () => {
    let fail = true;
    const saved: unknown[] = [];
    const store = {
      update: async (patch: { notes: string }) => {
        if (fail) throw new Error('refused');
        saved.push(patch);
      },
    };
    let notice: string | null = null;
    await saveGuidedChange(store, { notes: 'a' }, (n) => (notice = n));
    assert.match(notice ?? '', /^Could not save this change on this phone\./);
    assert.deepEqual(saved, []);
    fail = false;
    await saveGuidedChange(store, { notes: 'ab' }, (n) => (notice = n));
    assert.equal(notice, null);
    assert.deepEqual(saved, [{ notes: 'ab' }]);
  });
});

test('each control calls its write function', async () => {
  const weather = await src('features/weather/components/WeatherSettings.tsx');
  const home = await src('features/home/components/HomeSection.tsx');
  const guided = await src('features/activities/screens/GuidedActivityScreen.tsx');
  assert.match(weather, /saveWeatherSetting\(store, patch/);
  assert.match(home, /showHiddenSection\(home\.store, hidden, id, setError\)/);
  assert.match(guided, /saveGuidedChange\(activity\.store, patch, setSaveError\)/);
});
