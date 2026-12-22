import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latestHrView, liveHrView } from '../src/features/devices/strap/labels.ts';
import { STALE_MS, type StrapState } from '../src/features/devices/strap/StrapSession.ts';

// #4387: the picture-in-picture feed reads one number, so it smooths the tail of the trace, not all
// of it. The number, zone and liveness must be those of the full trace.
const profile = { maxHr: 190, restingHr: 60 };
const NOW = 10_000_000;

function trace(length: number, last = NOW - 1_000) {
  return Array.from({ length }, (_, i) => ({
    at: last - (length - 1 - i) * 1_000,
    // a made-up wave with the odd spike, so the median has something to reject
    bpm: i % 97 === 0 ? 210 : 110 + ((i * 37) % 55),
  }));
}
function strap(samples: { at: number; bpm: number }[], over: Partial<StrapState> = {}) {
  const lastSample = samples.at(-1);
  return {
    paired: { id: 'strap-1', name: 'Test strap' },
    link: 'connected',
    worn: true,
    bpm: lastSample?.bpm ?? null,
    bpmAt: lastSample?.at ?? null,
    trace: samples,
    ...over,
  } as unknown as StrapState;
}
function sameAsFullTrace(state: StrapState, now = NOW) {
  const full = liveHrView(state, now, null, profile);
  const latest = latestHrView(state, now, profile);
  assert.equal(latest.bpm, full.bpm);
  assert.equal(latest.live, full.live);
  assert.deepEqual(latest.zone, full.zone);
  return { full, latest };
}

test('a 5,400-sample trace gives the same bpm, zone and liveness from its tail', () => {
  const { full } = sameAsFullTrace(strap(trace(5_400)));
  assert.ok(full.bpm !== null && full.live);
});

test('every length of trace from 0 to 12 agrees, at each possible final sample', () => {
  for (let length = 0; length <= 12; length++) {
    for (let shift = 0; shift < 40; shift++) {
      const samples = trace(length).map((s, i) => ({ ...s, bpm: s.bpm + ((i * shift) % 9) }));
      sameAsFullTrace(strap(samples));
    }
  }
});

test('with one or two samples the tail is the whole trace', () => {
  for (const length of [1, 2]) {
    const state = strap(trace(length));
    assert.equal(latestHrView(state, NOW, profile).points.length, length);
    sameAsFullTrace(state);
  }
});

test('an empty trace falls back to the raw reading in both', () => {
  const { full } = sameAsFullTrace(strap([], { bpm: 140, bpmAt: NOW - 500 }));
  assert.equal(full.bpm, 140);
});

test('a stale last sample is held, not live, in both', () => {
  const state = strap(trace(5_400, NOW - STALE_MS - 1));
  const { full, latest } = sameAsFullTrace(state);
  assert.equal(full.live, false);
  assert.equal(latest.stale, true);
});

test('a strap off the chest or disconnected is not live in either', () => {
  sameAsFullTrace(strap(trace(300), { worn: false }));
  sameAsFullTrace(strap(trace(300), { link: 'waiting' }));
});

test('the tail is what is smoothed: at most three samples reach it', () => {
  assert.equal(latestHrView(strap(trace(5_400)), NOW, profile).points.length, 3);
});
