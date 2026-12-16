import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { FLAT_WEIGHT_KG, recomp, recompRowsSpec } from '../src/features/trials/data/recomp-lens.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { trialById } from '../src/features/trials/registry.ts';

const TODAY = '2026-12-12';
const day = (offset: number) => shiftDateStr(TODAY, offset);
const row = (offset: number, fields: Record<string, number | null>) => ({ date: day(offset), ...fields });
const src = (path: string) => readFileSync(new URL(`../src/features/trials/${path}`, import.meta.url), 'utf8');
const line = (windowIndex: number, key: string, rows: Parameters<typeof recomp>[0]) => recomp(rows, TODAY)[windowIndex].lines.find((l) => l.key === key);

test('the trial is in the hub, off until switched on, and shares the year of body rows', async () => {
  assert.equal(trialById('recomp-lens')?.screen, 'more-trial-recomp-lens');
  assert.equal(defaultTrialState()['recomp-lens'].on, false);
  assert.equal(recompRowsSpec, yearRowsSpec);
  const views = TRIAL_VIEWS['recomp-lens']();
  assert.equal(views.length, 1);
  assert.equal(views[0].path, '/api/body-metadata');
  const forgotten: unknown[][] = [];
  const resources = { forgetViews: async (v: unknown[]) => void forgotten.push(v) } as never;
  await forgetTrialViews(resources, 'recomp-lens', ['recomp-lens']);
  assert.equal(forgotten.length, 1, 'forgotten when nothing else reads it');
  await forgetTrialViews(resources, 'recomp-lens', ['recomp-lens', 'tape-measurements']);
  assert.equal(forgotten.length, 1, 'kept while Tape measurements still reads it');
});

test('a full history: both windows, with scale figures, side by side', () => {
  const rows = [
    row(-83, { weightKg: 84, waistCm: 90 }), // outside both windows: 12 weeks is 84 days, day -83 is the first day of it
    row(-84, { weightKg: 99, waistCm: 99 }), // one day outside the 12-week window
    row(-60, { weightKg: 83, waistCm: 89, fatFreeMassKg: 62, skeletalMusclePct: 40 }),
    row(-50, { weightKg: 82.5, waistCm: 88.5, fatFreeMassKg: 62.2, skeletalMusclePct: 40.2 }),
    row(-30, { weightKg: 82, waistCm: 87, fatFreeMassKg: 62.4, skeletalMusclePct: 40.5 }),
    row(-1, { weightKg: 82.2, waistCm: 86, fatFreeMassKg: 62.6, skeletalMusclePct: 40.9 }),
  ];
  const [eight, twelve] = recomp(rows, TODAY);
  assert.equal(eight.title, 'Last 8 weeks');
  assert.equal(twelve.title, 'Last 12 weeks');
  assert.deepEqual(eight.lines.map((l) => l.key), ['weightKg', 'waistCm', 'fatFreeMassKg', 'skeletalMusclePct']);
  const w8 = eight.lines[0];
  assert.equal(w8.readings, 3, 'the weigh-ins inside 56 days: day -60 is outside');
  assert.equal(w8.text, 'Weight: −0.3 kg, 82.5 kg on 23 Oct to 82.2 kg on 11 Dec (3 readings)');
  const w12 = twelve.lines[0];
  assert.equal(w12.readings, 5, 'day -83 counts, day -84 does not');
  assert.equal(w12.change, 82.2 - 84);
  assert.match(w12.text, /^Weight: −1\.8 kg, 84\.0 kg on 20 Sept to 82\.2 kg on 11 Dec \(5 readings\)$/);
  assert.match(twelve.lines[2].text, /^Fat-free mass: \+0\.6 kg, 62\.0 kg on 13 Oct to 62\.6 kg on 11 Dec \(4 readings\)$/);
  assert.match(twelve.lines[3].text, /^Skeletal muscle: \+0\.9 points, 40\.0% on 13 Oct to 40\.9% on 11 Dec \(4 readings\)$/);
});

test('flat weight with a smaller waist says so in one line, per window', () => {
  const rows = [row(-50, { weightKg: 82, waistCm: 88 }), row(-1, { weightKg: 82 + FLAT_WEIGHT_KG, waistCm: 86 })];
  const [eight] = recomp(rows, TODAY);
  assert.equal(eight.note, 'Your weight is about the same (+0.5 kg) and your waist is down 2.0 cm.');
  assert.match(eight.spoken, /Your weight is about the same/);
  assert.equal(recomp([row(-50, { weightKg: 82, waistCm: 88 }), row(-1, { weightKg: 80, waistCm: 86 })], TODAY)[0].note, null, 'weight moved');
  assert.equal(recomp([row(-50, { weightKg: 82, waistCm: 86 }), row(-1, { weightKg: 82, waistCm: 85.5 })], TODAY)[0].note, null, 'waist barely moved');
  assert.equal(recomp([row(-50, { weightKg: 82, waistCm: 86 }), row(-1, { weightKg: 82 })], TODAY)[0].note, null, 'no second waist reading');
});

test('a short history: under two readings in a window that figure says not enough readings, and no change is shown', () => {
  const rows = [row(-70, { weightKg: 83, waistCm: 90 }), row(-5, { weightKg: 82, waistCm: 89 }), row(-3, { weightKg: 81.5 })];
  const [eight, twelve] = recomp(rows, TODAY);
  assert.equal(eight.lines[0].change, 0 - 0.5, '-5 to -3: two weigh-ins');
  assert.equal(eight.lines[1].text, 'Waist: not enough readings yet: 1 of at least 2');
  assert.equal(eight.lines[1].change, null);
  assert.equal(twelve.lines[1].text.startsWith('Waist: −1.0 cm'), true, 'the 12-week window has two waist readings');
  assert.equal(eight.lines.some((l) => l.key === 'fatFreeMassKg'), false, 'no scale readings: no scale rows');
});

test('an empty history has no readings in any figure, and one reading is not a change', () => {
  for (const window of recomp([], TODAY)) {
    assert.deepEqual(window.lines.map((l) => l.key), ['weightKg', 'waistCm']);
    assert.ok(window.lines.every((l) => l.readings === 0 && l.change === null && l.text.includes('not enough readings')));
  }
  assert.equal(line(0, 'fatFreeMassKg', [row(-2, { fatFreeMassKg: 60 })])?.text, 'Fat-free mass: not enough readings yet: 1 of at least 2');
});

test('impossible values and dates are left out; a day with two rows counts once (the last)', () => {
  const rows = [
    row(-10, { weightKg: 0, waistCm: -3 }),
    row(-9, { weightKg: Number.NaN }),
    { date: 'garbage', weightKg: 70 },
    row(-8, { weightKg: 80 }),
    row(-8, { weightKg: 81 }),
    row(-2, { weightKg: 82 }),
  ];
  const weight = line(0, 'weightKg', rows)!;
  assert.equal(weight.readings, 2);
  assert.equal(weight.change, 1);
  assert.equal(line(0, 'waistCm', rows)!.readings, 0);
});

test('every window is one TalkBack stop with its label and counts; nothing is advice; nothing is derived', () => {
  const [eight] = recomp([row(-20, { weightKg: 80, waistCm: 88 }), row(-1, { weightKg: 79, waistCm: 87 })], TODAY);
  assert.equal(
    eight.spoken,
    'Last 8 weeks, 18 Oct to 12 Dec. Weight: −1.0 kg, 80.0 kg on 22 Nov to 79.0 kg on 11 Dec (2 readings). Waist: −1.0 cm, 88.0 cm on 22 Nov to 87.0 cm on 11 Dec (2 readings).',
  );
  const screen = src('screens/RecompLensTrialScreen.tsx');
  const data = src('data/recomp-lens.ts');
  assert.match(screen, /useTrialResource\(recompRowsSpec\(today\), gate\)/);
  assert.match(screen, /<TrialOff \/>/);
  assert.match(screen, /Couldn’t load your readings/);
  assert.match(screen, /label=\{window\.spoken\}/);
  assert.doesNotMatch(screen + data, /you should|try to|recommend|aim for|healthy|fetch\(|\.post\(|\.put\(/i);
  assert.doesNotMatch(data, /bodyComposition\(|cunningham|bmr/i, 'no composition worked out from weight and body fat: the scale’s own stored figures only');
  assert.doesNotMatch(screen + data, /colors\.(danger|warning|success)|tone="(danger|warning|success)"/);
});
