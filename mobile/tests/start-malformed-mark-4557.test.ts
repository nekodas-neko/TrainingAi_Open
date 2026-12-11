// #4557 fix round: an answer whose `degraded` is not a list must start exactly as it does on main.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig, rmOf } from './start-rig-4557.ts';

const shapes: Array<[string, unknown]> = [
  ['5', 5], ['{}', {}], ['true', true], ['null', null], ["''", ''],
  ["'starting estimates'", 'starting estimates'], ['[5]', [5]], ['[null]', [null]],
];

for (const [label, shape] of shapes) {
  test(`#4557 degraded ${label} starts as on main, with one read`, async (t) => {
    const clean = await rig(t);
    clean.replies.push(clean.answer(70, false));
    const expected = await clean.started();

    const r = await rig(t);
    r.replies.push(r.answer(70, false, (x) => (x.degraded = shape)));
    const got = await r.started();
    assert.ok(got.id, 'Start did not fail');
    assert.equal(r.reads(), 1);
    assert.equal(rmOf(got.workout), 70);
    assert.equal(got.workout, expected.workout);
  });
}
