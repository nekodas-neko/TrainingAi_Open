// #3718: the daily check now suggests rest on three signals of the AI prompt's rest-day rule. The
// server names them in `restSignals`; Preview keeps the known ones and Home's card words each.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalog, readSavedCatalog } from '../src/features/workouts/catalog.ts';
import { deloadWhy } from '../src/features/home/data/recommendation-reasons.ts';
import { workoutFixture } from './workout-fixture.ts';

test('the rest signals ride from the response into the saved catalog, unknown ones dropped', () => {
  const f = workoutFixture();
  const next = {
    ...f.next,
    deloadOrRestRecommended: true,
    deloadStrength: 'recommended',
    consecutiveTrainingDays: 0,
    restSignals: ['spo2Low', 'somethingNewer', 'sleepAndHrvLow'],
  };
  const catalog = buildCatalog(f.meta, next, f.all, f.reader);
  assert.deepEqual(catalog.recommendation.restSignals, ['spo2Low', 'sleepAndHrvLow']);
  const saved = readSavedCatalog(JSON.stringify(catalog), f.reader);
  assert.deepEqual(saved?.recommendation.restSignals, ['spo2Low', 'sleepAndHrvLow']);
  assert.equal(buildCatalog(f.meta, { ...f.next, restSignals: 'x' }, f.all, f.reader).recommendation.restSignals, undefined);
});

test('the card says why for each new signal, with a cause beside the two choices', () => {
  const why = deloadWhy({
    deloadOrRestRecommended: true,
    deloadStrength: 'strong',
    consecutiveTrainingDays: 0,
    restSignals: ['readinessVeryLow', 'spo2Low'],
    signals: { ouraReadiness: 38, ouraReadinessModelVersion: 'v18:baseline-centre-75:2026-11-15' },
  });
  assert.equal(why.cause, 'Readiness very low');
  assert.deepEqual(why.reasons.map((r) => r.kind), ['readiness', 'spo2']);
  assert.equal(why.reasons[0].text, 'Readiness 38 — under 45, low enough that a rest day is the better call.');
  assert.equal(
    deloadWhy({ deloadOrRestRecommended: true, deloadStrength: 'recommended', restSignals: ['sleepAndHrvLow'] }).cause,
    'Sleep and HRV both low',
  );
});

test('Preview keeps exactly the kinds the shared decision defines', async () => {
  const { REST_SIGNAL_KINDS } = await import('@trainingai/shared/ai-periodization/daily-rest-decision');
  const { recommendationRestSignals } = await import('../src/features/workouts/catalog.ts');
  assert.deepEqual(recommendationRestSignals([...REST_SIGNAL_KINDS, 'somethingNewer']), [...REST_SIGNAL_KINDS]);
});

// #3718 step 2: the model no longer answers rest, so "rest today" on Home and in Preview reads the
// daily check's `deloadOrRestRecommended` and nothing from the stored plan's action.
test("Home's card and Preview's start card follow the daily check, not the stored plan's action", async () => {
  const { homeRecommendationModel } = await import('../src/features/home/data/recommendation-model.ts');
  const { planStartModel } = await import('../src/features/workouts/data/plan-start.ts');
  const f = workoutFixture();
  const withRest = (on: boolean) =>
    buildCatalog(f.meta, { ...f.next, deloadOrRestRecommended: on, deloadStrength: 'recommended', consecutiveTrainingDays: 0, restSignals: on ? ['spo2Low'] : [] }, f.all, f.reader, 123);
  const input = (catalog: ReturnType<typeof buildCatalog>) => ({
    catalog, catalogLoading: false, trained: [], active: undefined, restChoice: undefined,
    mood: { soreMuscles: [], energyLevel: 'good' }, moodFailed: false, today: '2026-12-03',
  }) as never;
  const on = homeRecommendationModel(input(withRest(true)));
  const off = homeRecommendationModel(input(withRest(false)));
  assert.equal(on.kind === 'session' && on.action, 'deload');
  assert.equal(off.kind === 'session' && off.action, 'start');
  // A plan that says "stay" still shows the daily check's rest suggestion in Preview's toggle.
  const prescription = { phase: 'accumulation', phaseAction: 'stay', reasoning: 'Fine.', deload: false, estimatedSessionDurationMin: 60, exercises: [] } as never;
  const base = {
    aiDynamic: true, sessionId: 's1', sessionName: 'Upper', isBaseline: false, exercises: [], asSent: [], durationMinutes: 60,
    phaseDetail: 'Accumulation', preparing: false, prescription, prescriptionStatus: 'auto_applied', deloadChosen: false, active: null, units: {},
  } as never;
  const suggested = planStartModel({ ...(base as object), suggestedToday: true } as never);
  assert.equal(suggested?.suggestion, null);
});
