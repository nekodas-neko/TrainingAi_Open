// #5104: two queued saves for one day end with every answer kept and the newest winning, on the
// phone's copy and in what a set-aside one still sends. The real stores' rules run. Made-up values.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overlayCheckin } from '../src/features/health/data/checkin.ts';
import { trimOlderCheckins } from '../src/core/sync/checkin-remainder.ts';

const older = {
  id: 'a',
  payload: { phase: 'morning', sleepQualityFeel: 2, sleepQualityFeelTouched: true, illnessContext: 'sick' },
};
const newer = { id: 'b', payload: { phase: 'morning', illnessContext: 'alcohol' } };

test('queued saves lie over the day in order, each only where it speaks', () => {
  assert.deepEqual(overlayCheckin({ vsNormal: 'same' }, [older, newer]), {
    vsNormal: 'same',
    phase: 'morning',
    sleepQualityFeel: 2,
    sleepQualityFeelTouched: true,
    illnessContext: 'alcohol',
  });
  assert.equal(overlayCheckin(undefined, []), null);
});

test('a set-aside save keeps what the newer one did not give, and goes when nothing is left', () => {
  const trimmed = trimOlderCheckins([older, newer], new Set(['a']), () => [newer]);
  assert.deepEqual(trimmed.queue[0].payload, {
    phase: 'morning',
    sleepQualityFeel: 2,
    sleepQualityFeelTouched: true,
  });
  assert.equal(trimmed.emptied.size, 0);
  const gone = trimOlderCheckins([older, newer], new Set(['a']), () => [older]);
  assert.deepEqual([...gone.emptied], ['a']);
  assert.deepEqual(gone.queue, [newer]);
});
