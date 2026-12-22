import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { reads, userId } from './fixtures/trials-trainer-stubs.ts';

// #4995 item 3: "Create one in Programs, then come back" had no way to get to Programs.
const stubs = here('./trials-trainer-stubs.ts');
const src = (file: string) => here(`../../src/features/${file}`);
const UI = '../../../shared/ui';
const common = [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../../workouts/data/useWorkoutAction', '../data/useTrials', '../data/useTrialResource', '../data/useSentRecorder', '../components/InlineRetry', '../components/TrialOff'];
const dom = await loadDom([
  { from: src('trials/screens/SendToSeveralTrialScreen.tsx'), to: stubs, specifiers: common },
  { from: src('trials/components/TrainerBuild.tsx'), to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/data/useWorkoutAction', './InlineRetry'] },
]);
const { SendToSeveralTrialScreen } = await import('../src/features/trials/screens/SendToSeveralTrialScreen.tsx');
const { TrainerBuild } = await import('../src/features/trials/components/TrainerBuild.tsx');

let opened = 0;
const openPrograms = () => void (opened += 1);
beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  reads.clear();
  opened = 0;
});
after(async () => dom.act(async () => dom.root.render(null)));

test('send to several, with no programs of your own: a button to Programs', async () => {
  reads.set('/api/trainer/relationships', {
    data: { asTrainee: [], asTrainer: [{ id: 'r-1', trainerId: userId.current, traineeId: 'user-2', status: 'accepted', otherUser: { id: 'user-2', displayName: 'Sam Test', name: null, avatar: null } }] },
  });
  reads.set('/api/workout-templates', { data: { programs: [] } });
  await dom.act(async () => dom.root.render(dom.h(SendToSeveralTrialScreen, { onBack: () => {}, openPrograms })));
  await dom.click('Open Programs');
  assert.equal(opened, 1);
});

test('building for one person, with no programs of your own: a button to Programs', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(TrainerBuild, {
        relationship: { id: 'r-1', otherUser: { id: 'user-2', displayName: 'Sam Test', name: null, avatar: null } },
        programs: [],
        receivedProgramIds: [],
        loading: false,
        failed: false,
        onRetry: () => {},
        userId: userId.current,
        actions: null,
        openPrograms,
        onClose: () => {},
      }),
    ),
  );
  await dom.click('Open Programs');
  assert.equal(opened, 1);
});
