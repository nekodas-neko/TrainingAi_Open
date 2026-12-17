import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { TRAINER_NOTES_KEY } from '../src/features/trials/data/trainer-notes.ts';
import { SENT_RECORD_KEY } from '../src/features/trials/data/sent-record.ts';
import { assignBodyFor } from '../src/features/trials/data/trainer-assign.ts';
import { programSpec } from '../src/features/workouts/data/models.ts';
import { TrainerActions } from '../src/features/trials/data/trainer-actions.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, gateQuiet, phone, setLoadedRelationships, userId } from './fixtures/trials-trainer-stubs.ts';

// Review of #4881, item 1: a person who stops being accepted loses their note and kept sends even when no Trial page is open,
// and a later new acceptance of the same person (a new relationship) starts empty.
const NOW = Date.UTC(2026, 11, 17, 2, 0, 0); // local midday, Sydney
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const stubs = here('./trials-trainer-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('data/useTrainerStoresPrune.ts'),
    to: stubs,
    specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider', './useTrials'],
  },
]);
const { TrainerStoresPruner } = await import('../src/features/trials/data/useTrainerStoresPrune.ts');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');

const ME = 'user-a';
const R1 = '10000000-0000-4000-8000-000000000001';
const R2 = '10000000-0000-4000-8000-000000000002';
const R3 = '10000000-0000-4000-8000-000000000003';
const SAM = '00000000-0000-4000-8000-000000000011';
const ARO = '00000000-0000-4000-8000-000000000012';
const rel = (id: string, traineeId: string, status = 'accepted') => ({
  id,
  trainerId: ME,
  traineeId,
  status,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  otherUser: { id: traineeId, displayName: 'Test Person', name: null, avatar: null },
});
const note = (text: string) => ({ note: text, reviewOn: null });
const pid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const source = programSpec.schema.parse({
  programs: [
    {
      id: pid(1),
      userId: ME,
      name: 'Strength 4-day',
      isActive: false,
      sessions: [
        { id: pid(2), programId: pid(1), name: 'Day A', position: 0, exercises: [{ id: pid(3), sessionId: pid(2), exerciseName: 'Squat', position: 0 }] },
      ],
    },
  ],
}).programs[0]!;
const sent = [{ at: '2026-11-20T02:00:00.000Z', programId: source.id, body: assignBodyFor(source) }];
const settle = () => dom.act(async () => dom.wait(30));
const keys = (key: string) => Object.keys(JSON.parse(phone.get(key) ?? '{}'));
const seed = () => {
  phone.set(TRAINER_NOTES_KEY, JSON.stringify({ [R1]: note('Left off at week 3'), [R2]: note('Shoulder next') }));
  phone.set(SENT_RECORD_KEY, JSON.stringify({ [R1]: sent, [R2]: sent }));
};
beforeEach(async () => {
  phone.clear();
  control.down = false;
  control.sets = 0;
  gateQuiet.current = 'on';
  userId.current = ME;
  clearHeldTrialStored();
  setLoadedRelationships(null);
  await dom.act(async () => dom.root.render(dom.h(TrainerStoresPruner)));
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

// A resources object for TrainerActions: the write is answered with the relationship as the server now has it.
const actionsFor = (changed: unknown) =>
  new TrainerActions({
    connection: { userId: ME },
    write: async () => ({ relationship: changed }),
    invalidate: () => undefined,
    load: () => Promise.reject(new Error('offline')),
  } as never);

test('(a) revoking through TrainerActions takes the person’s note and kept sends off the phone, with no Trial page open and the re-read failing', async () => {
  seed();
  await actionsFor(rel(R1, SAM, 'revoked')).respond('revoke', rel(R1, SAM) as never);
  await settle();
  assert.deepEqual(keys(TRAINER_NOTES_KEY), [R2]);
  assert.deepEqual(keys(SENT_RECORD_KEY), [R2]);
});

test('(b) ended by the other person: the next relationships read that lands takes their note and kept sends off', async () => {
  seed();
  setLoadedRelationships({ asTrainer: [rel(R2, ARO), rel(R1, SAM, 'revoked')], asTrainee: [] });
  await settle();
  assert.deepEqual(keys(TRAINER_NOTES_KEY), [R2]);
  assert.deepEqual(keys(SENT_RECORD_KEY), [R2]);
});

test('(c) the same person accepted again is a new relationship and starts empty; the old note never comes back', async () => {
  seed();
  setLoadedRelationships({ asTrainer: [rel(R3, SAM), rel(R2, ARO)], asTrainee: [] });
  await settle();
  assert.deepEqual(keys(TRAINER_NOTES_KEY), [R2], 'the old relationship’s note went; the new one has none');
  assert.deepEqual(keys(SENT_RECORD_KEY), [R2]);
});

test('both Trials off: a read that lands prunes nothing; and a value that cannot be read is left as it is', async () => {
  seed();
  gateQuiet.current = 'off';
  await dom.act(async () => dom.root.render(dom.h(TrainerStoresPruner, { key: 'off' })));
  setLoadedRelationships({ asTrainer: [rel(R2, ARO)], asTrainee: [] });
  await settle();
  assert.deepEqual(keys(TRAINER_NOTES_KEY), [R1, R2]);
  gateQuiet.current = 'on';
  phone.set(TRAINER_NOTES_KEY, '{"half');
  await dom.act(async () => dom.root.render(dom.h(TrainerStoresPruner, { key: 'on' })));
  await settle();
  assert.equal(phone.get(TRAINER_NOTES_KEY), '{"half', 'a damaged value is never written over');
  assert.deepEqual(keys(SENT_RECORD_KEY), [R2], 'the other key is still pruned');
});
