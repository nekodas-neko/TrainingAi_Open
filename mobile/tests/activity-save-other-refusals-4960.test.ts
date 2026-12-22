import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dom, errorUnder, headerText, input, openEditor, sim, type } from './fixtures/activity-save-harness.ts';

// #4960: a refusal that is not about distance named the title and notes, which were not the cause.
const log = {
  id: '10000000-0000-4000-8000-000000004961',
  date: '2026-03-02',
  activityType: 'run',
  title: 'Easy run',
  durationMin: 30,
  distanceKm: 5,
};
const save = () => dom.click('Save changes');

for (const [typed, sentence] of [
  ['abc', 'Enter the duration as a number of minutes, like 30.'],
  ['5000', 'The duration cannot be more than 1440 min (24 hours).'],
  ['-5', 'The duration cannot be less than 0 min.'],
] as const) {
  test(`a duration of ${typed} is refused under the Duration field, and editing it clears that`, async () => {
    await openEditor(log);
    await type('Duration (min)', typed);
    await save();
    assert.equal(sim.saved.length, 0);
    assert.equal(sim.closed, 0);
    assert.equal(errorUnder('Duration (min)'), sentence);
    assert.equal(headerText(), '', 'the header has nothing more to say');
    await type('Duration (min)', '31');
    assert.equal(errorUnder('Duration (min)'), '');
  });
}

for (const [recorded, sentence] of [
  [{ caloriesBurned: 9000 }, 'The recorded calories look wrong for this time.'],
  [{ steps: 9000, cadenceSource: 'strap' }, 'The recorded steps look wrong for this time.'],
  [{ avgHr: 150, maxHr: 120 }, 'The recorded heart rate looks wrong.'],
  [{ elevationGainM: -5 }, 'This activity has a value that cannot be saved.'],
] as const) {
  test(`${Object.keys(recorded)[0]} that cannot be saved is named, not the title or notes`, async () => {
    await openEditor({ ...log, ...recorded });
    await type('Title', 'Renamed');
    await save();
    assert.equal(sim.saved.length, 0);
    assert.equal(headerText(), sentence);
  });
}

test('an empty title is named in the header', async () => {
  await openEditor(log);
  await type('Title', ' ');
  await save();
  assert.equal(headerText(), 'Check the title, then save again.');
});

const tooFar = 'That distance does not fit the recorded time of 30 min. The longest distance that fits is 60.0 km.';

for (const edited of ['Distance (km)', 'Duration (min)']) {
  test(`a distance refused in the editor is said under its field, and editing ${edited} clears it`, async () => {
    await openEditor(log);
    await type('Distance (km)', '900');
    await save();
    assert.equal(errorUnder('Distance (km)'), tooFar);
    assert.equal(input('Distance (km)').value, '900');
    assert.equal(headerText(), '', 'no validator output in the header');
    assert.equal(sim.closed, 0);
    await type(edited, '31');
    assert.equal(errorUnder('Distance (km)'), '');
  });
}

test('the Distance field takes no more than 20 characters', async () => {
  await openEditor(log);
  assert.equal(input('Distance (km)').getAttribute('maxlength'), '20');
});

test('a time with a decimal is shown as it is, beside the limit worked from it', async () => {
  await openEditor({ ...log, durationMin: 20.4 });
  await type('Distance (km)', '900');
  await save();
  assert.equal(
    errorUnder('Distance (km)'),
    'That distance does not fit the recorded time of 20.4 min. The longest distance that fits is 40.8 km.',
  );
});

for (const duration of ['0', '']) {
  test(`with a duration of "${duration}" only the distance ceiling is named`, async () => {
    await openEditor(log);
    await type('Duration (min)', duration);
    await type('Distance (km)', '5000');
    await save();
    assert.match(errorUnder('Distance (km)'), /^The distance cannot be more than 2,?880(\.0)? km\.$/);
  });
}
