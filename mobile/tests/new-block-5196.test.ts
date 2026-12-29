import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { newBlockCard, newBlockPlace, startNewBlock } from '../src/features/home/data/new-block.ts';
import { programTile } from '../src/features/settings/data/profile.ts';
import { programWeekSpec } from '../src/features/workouts/data/models.ts';

const answer = {
  mode: 'cycle' as const,
  cycleCurrent: 12,
  cycleTotal: 12,
  phaseName: 'Accessory',
  blockComplete: true,
  programName: 'Block',
};
const offer = { programId: 'p1', anchor: null, phaseName: 'Accumulation' };

test('the card shows only when the server says a new block can be started', () => {
  assert.equal(newBlockCard(null, 'p1', true, false), null);
  // An older server: a finished block, and no offer.
  assert.equal(newBlockCard(programWeekSpec.schema.parse(answer), 'p1', true, false), null);
  const week = programWeekSpec.schema.parse({ ...answer, newBlock: offer });
  assert.deepEqual(newBlockCard(week, 'p1', true, false), {
    offer,
    title: 'You’ve finished this block',
    line: 'The next one starts again at building up, from the weights you’ve reached.',
  });
  assert.equal(newBlockCard(week, 'p2', true, false), null, 'another program is shown');
  assert.equal(newBlockCard(week, 'p1', true, true), null, 'a workout is under way');
  assert.equal(newBlockCard(week, 'p1', false, false), null, 'the open workout has not been read yet');
});

test('the card stays reachable when the recommended workout section is hidden', () => {
  assert.equal(newBlockPlace(['weekStrip', 'recommendation']), 'recommendation');
  assert.equal(newBlockPlace(['weekStrip']), 'top');
  assert.equal(newBlockPlace([]), 'top');
});

test('a first phase that is not the building one is named', () => {
  const week = programWeekSpec.schema.parse({ ...answer, newBlock: { ...offer, phaseName: 'Volume' } });
  assert.equal(
    newBlockCard(week, 'p1', true, false)?.line,
    'The next one starts again at Volume, from the weights you’ve reached.',
  );
});

test('the More tile says it is between blocks', () => {
  assert.deepEqual(programTile(answer, null), { label: 'Between blocks', value: '12/12' });
});

function writer(failure?: unknown) {
  const sent: unknown[] = [];
  const reread: string[][] = [];
  return {
    sent,
    reread,
    write: async (...args: unknown[]) => {
      sent.push(args.slice(0, 3));
      if (failure) throw failure;
      return { ok: true };
    },
    invalidate: (paths: string[]) => void reread.push(paths),
    refreshVisible: async () => {},
  };
}

test('the tap says which start it saw, and the reads are asked again', async () => {
  const resources = writer();
  let workouts = 0;
  assert.equal(await startNewBlock(resources, offer, () => workouts++), true);
  assert.deepEqual(resources.sent, [['POST', '/api/program-week/new-block', { programId: 'p1', anchor: null }]]);
  assert.ok(resources.reread[0]?.includes('/api/program-week'));
  assert.equal(workouts, 1);
});

test('already started is not an error; offline is, and both read again', async () => {
  const taken = writer(new ApiError(409));
  let back = false;
  taken.refreshVisible = async () => {
    await null;
    back = true;
  };
  assert.equal(await startNewBlock(taken, offer, () => {}), false, 'refused: the card says so');
  assert.equal(back, true, 'answered only once the reads are back');
  assert.equal(taken.reread.length, 1);
  const offline = writer(new Error('Network request failed'));
  await assert.rejects(startNewBlock(offline, offer, () => {}), /Network/);
  assert.equal(offline.reread.length, 1);
});
