// #5345: the unsaved activity's calories come from heart rate and the saved card's from the server's
// activity-and-time estimate, so the review card says its figure is an estimate. Made-up figures.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { estWorkoutKcalFromHr } from '@trainingai/shared/health/hr-energy';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { activityCards } from '../src/features/activities/data/activity-cards.ts';
import { activitySummary } from '../src/features/activities/data/activity-summary.ts';

const card = here('../../src/features/activities/components/ActivityCompleteCards.tsx');
const dom = await loadDom([
  {
    from: card,
    to: here('./review-calories-stubs-5345.ts'),
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider'],
  },
]);
const { HeartRateCard } = await import(card);
after(async () => dom.act(async () => dom.root.render(null)));

const start = Date.parse('2026-03-02T12:00:00+10:00');
const session = { startMs: start, endMs: start + 20 * 60_000, activeSec: 20 * 60, pausedRanges: [] };
const profile = { ageYears: 40, weightKg: 70, sex: 'female', maxHr: 180, restingHr: 60 };
const cards = (hr: unknown) => {
  const summary = activitySummary({ session, profile, hr } as never);
  return activityCards({
    summary, session: session as never, typeLabel: 'Run', timezone: 'Australia/Brisbane', savedSteps: null,
  });
};

test('the review card calls its calories an estimate and says why the saved one can differ', async () => {
  const { heartRate } = cards({ avgHr: 140, maxHr: 160, points: [] });
  await dom.act(async () => dom.root.render(dom.h(HeartRateCard, { heartRate })));
  const shown = (globalThis as any).document.getElementById('root').textContent;
  // The figure itself is the shared heart-rate formula's, unchanged.
  const kcal = Math.round(
    estWorkoutKcalFromHr({ durationMin: 20, avgBpm: 140, ageYears: 40, weightKg: 70, sex: 'female' })!,
  );
  assert.match(shown, new RegExp(`Calories \\(est\\.\\) ${kcal} kcal`));
  assert.match(shown, /Calories are an estimate until saved\. The saved figure uses the activity and time, not heart rate\./);
});

test('with no calories figure there is no line about one', () => {
  assert.equal(cards({ avgHr: null, maxHr: 160, points: [] }).heartRate!.note, null);
});
