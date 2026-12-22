import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  EXPERIMENT_KEY,
  clearHeldExperiments,
  endExperiment,
  experimentView,
  heldExperiment,
  holdExperiment,
  parseExperiment,
  readExperiment,
  startExperiment,
} from '../src/features/trials/data/experiment.ts';
import { trialsAccountKey } from '../src/features/trials/data/trial-state.ts';
import { sqliteFixture } from './storage-fixture.ts';

const ORIGIN = 'https://example.com';
const START = '2026-11-01';
const day = (offset: number) => shiftDateStr(START, offset);

/** Made-up body rows: the reading dated d follows day d - 1. Before: 60 bpm. During: 56 bpm. */
const rows = () =>
  Array.from({ length: 28 }, (_, index) => ({
    date: day(index - 13),
    restingHeartRate: day(index - 13) <= START ? 60 : 56,
    hrvMs: null,
  }));

test('a saved experiment is read back per account and survives a restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'experiment-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'phone.db');
  const first = sqliteFixture(file);
  const one = (await createLocalStorage(first.database)).account(ORIGIN, 'one');
  await startExperiment(one, { behaviour: 'steps', metric: 'rhr', start: START });
  first.connection.close();
  const second = sqliteFixture(file);
  t.after(() => second.connection.close());
  const reopened = await createLocalStorage(second.database);
  assert.deepEqual(await readExperiment(reopened.account(ORIGIN, 'one')), { behaviour: 'steps', metric: 'rhr', start: START });
  assert.equal(await readExperiment(reopened.account(ORIGIN, 'two')), null, 'another account has none');
});

test('there is one experiment at a time: starting again replaces it, and it can be ended', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const one = (await createLocalStorage(db.database)).account(ORIGIN, 'one');
  await startExperiment(one, { behaviour: 'steps', metric: 'rhr', start: START });
  await startExperiment(one, { behaviour: 'water', metric: 'hrv', start: day(3) });
  assert.deepEqual(await readExperiment(one), { behaviour: 'water', metric: 'hrv', start: day(3) });
  await endExperiment(one);
  assert.equal(await readExperiment(one), null);
});

test('a damaged saved experiment is no experiment', () => {
  for (const raw of [null, '', 'nope', '[]', '{"behaviour":"coffee","metric":"rhr","start":"2026-11-01"}', '{"behaviour":"steps","metric":"rhr","start":"soon"}']) {
    assert.equal(parseExperiment(raw), null, String(raw));
  }
});

test('the last experiment seen is held per account for a repeat visit', () => {
  clearHeldExperiments();
  const one = trialsAccountKey(ORIGIN, 'one');
  assert.equal(heldExperiment(one), undefined, 'first visit: unknown, so it shows a placeholder');
  holdExperiment(one, { behaviour: 'steps', metric: 'rhr', start: START });
  assert.equal(heldExperiment(one)?.start, START);
  assert.equal(heldExperiment(trialsAccountKey(ORIGIN, 'two')), undefined, 'another account sees nothing of it');
  holdExperiment(one, null);
  assert.equal(heldExperiment(one), null, 'ended is known, not unknown');
  clearHeldExperiments();
});

test('it counts the days, then compares 14 before with 14 during with the same wording', () => {
  const experiment = { behaviour: 'steps', metric: 'rhr', start: START } as const;
  const running = experimentView(experiment, null, day(4));
  assert.equal(running.state, 'running');
  assert.equal(running.state === 'running' && running.progress, 'Day 5 of 14');
  const finished = experimentView(experiment, rows(), day(14));
  assert.equal(finished.state, 'finished');
  if (finished.state !== 'finished') return;
  assert.equal(finished.enough, true);
  assert.equal(finished.headline, '−4.0 bpm during vs before');
  assert.deepEqual(finished.lines, [
    { label: 'During', text: '56.0 bpm · 14 days' },
    { label: 'Before', text: '60.0 bpm · 14 days' },
    { label: 'Difference', text: '−4.0 bpm' },
  ]);
  assert.match(finished.periods, /^Before: .* to .*\. During: .* to .*\.$/);
});

test('with too few readings it shows the counts, not a difference', () => {
  const experiment = { behaviour: 'water', metric: 'rhr', start: START } as const;
  const sparse = rows().filter((row) => row.date <= day(-9) || row.date >= day(12));
  const view = experimentView(experiment, sparse, day(20));
  assert.equal(view.state === 'finished' && view.enough, false);
  assert.match(view.state === 'finished' ? view.headline : '', /^Not enough days yet: \d+ of at least 5 on each side$/);
});

test('a finished experiment waits for the readings rather than reading "not enough days"', () => {
  const view = experimentView({ behaviour: 'steps', metric: 'rhr', start: START }, null, day(20));
  assert.equal(view.state === 'finished' && view.needsRows, true);
});

test('an experiment on a days-read behaviour or reading with no days data is "could not read", not "not enough days"', () => {
  const finished = (experiment: { behaviour: never; metric: never; start: string }, hasDays: boolean) => {
    const view = experimentView(experiment, rows(), day(20), hasDays);
    return view.state === 'finished' && view.needsRows;
  };
  assert.equal(finished({ behaviour: 'supplements' as never, metric: 'rhr' as never, start: START }, false), true);
  assert.equal(finished({ behaviour: 'steps' as never, metric: 'sleepScore' as never, start: START }, false), true);
  assert.equal(finished({ behaviour: 'steps' as never, metric: 'rhr' as never, start: START }, false), false, 'body-only is unaffected');
  assert.equal(finished({ behaviour: 'supplements' as never, metric: 'readiness' as never, start: START }, true), false, 'with days it is judged');
});

test('it writes nothing to the server: the only store is this phone’s, under one key', () => {
  const data = readFileSync(join(import.meta.dirname, '../src/features/trials/data/experiment.ts'), 'utf8');
  const hook = readFileSync(join(import.meta.dirname, '../src/features/trials/data/useExperiment.ts'), 'utf8');
  assert.equal(EXPERIMENT_KEY, 'trials.experiment.v1');
  assert.doesNotMatch(data + hook, /\.(post|put|patch|delete)\(|fetch\(|connection\.get/);
  assert.match(hook, /useLocalStorage/);
});
