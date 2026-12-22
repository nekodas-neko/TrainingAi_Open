import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { accountWipeCount } from '../src/core/account-caches.ts';
import { during, wiped } from './fixtures/native-data-actions-stubs-4964.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4964: account deletion wipes the phone too, so typing waiting on a timer must see that wipe.
const hook = here('../../src/features/settings/data/useNativeDataActions.ts');
const dom = await loadDom([
  {
    from: hook,
    to: here('./native-data-actions-stubs-4964.ts'),
    specifiers: [
      '../../activities/data/map-tiles',
      '../../health/data/HealthDataProvider',
      '../../home/data/HomeProvider',
      '../../nutrition/data/NutritionProvider',
      '../../workouts/logging/WorkoutJournalProvider',
      '../../workouts/WorkoutProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../health/HealthProvider',
      '../../../core/storage/StorageProvider',
      '../../account/AccountProvider',
      './refreshAccountViews',
      '../../activities/data/ActivityProvider',
      '../../workouts/data/HistoryQueueProvider',
      './HistoryDownloadProvider',
      '../../devices/strap/StrapProvider',
      '../../devices/scale/ScaleProvider',
      './device-uploads',
      '../../../integrations/device-health/platform',
      '../../trials/data/useTrials',
      '../../trials/registry',
      './sync-now-steps',
      './sync-now-state',
    ],
  },
]);
const { useNativeDataActions } = await import(hook);
after(() => dom.act(async () => dom.root.render(null)));

test('account deletion counts its wipe before the delete runs', async () => {
  let actions: { clearAccount(): Promise<void> } | null = null;
  const Probe = () => {
    actions = useNativeDataActions();
    return null;
  };
  await dom.act(async () => dom.root.render(dom.h(Probe)));
  const before = accountWipeCount();
  let atDelete = before;
  during.current = () => {
    atDelete = accountWipeCount();
  };
  await actions!.clearAccount();
  assert.deepEqual(wiped, ['https://example.com u1']);
  assert.ok(atDelete > before, 'counted before the delete');
  assert.ok(accountWipeCount() > atDelete, 'and after it, for anything typed while it ran');
});
