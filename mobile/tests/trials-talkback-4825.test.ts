import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { retryLabel, spokenCard, spokenRow } from '../src/features/trials/data/spoken.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4825: one TalkBack stop per row and per card, and buttons that say whose they are.
const stubs = here('./trials-screen-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = ['../../../shared/ui'];
const dom = await loadDom([
  { from: src('components/SpokenRow.tsx'), to: stubs, specifiers: UI },
  { from: src('components/ComparisonLines.tsx'), to: stubs, specifiers: UI },
  { from: src('components/InlineRetry.tsx'), to: stubs, specifiers: UI },
]);
const { SpokenRow } = await import('../src/features/trials/components/SpokenRow.tsx');
const { ComparisonLines } = await import('../src/features/trials/components/ComparisonLines.tsx');
const { InlineRetry } = await import('../src/features/trials/components/InlineRetry.tsx');
const root = () => (globalThis as unknown as { document: Document }).document.getElementById('root')!;
const render = (element: unknown) => dom.act(async () => dom.root.render(element));
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a row of a name and a figure is one accessible stop that reads "name: figure"', async () => {
  await render(dom.h(SpokenRow, { label: 'Push', text: '24 sets · 40%' }));
  const stops = root().querySelectorAll('[data-accessible=true]');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].getAttribute('aria-label'), 'Push: 24 sets · 40%');
  assert.match(stops[0].textContent ?? '', /Push.*24 sets/);
});

test('each ComparisonLines row is its own single stop, so a comparison is one stop per line, not two', async () => {
  const lines = [
    { label: '5 km', text: '20:10 · 4:02 per km' },
    { label: '10 km', text: '42:00 · 4:12 per km' },
  ];
  await render(dom.h(ComparisonLines, { lines }));
  const stops = [...root().querySelectorAll('[data-accessible=true]')];
  assert.deepEqual(stops.map((s) => s.getAttribute('aria-label')), ['5 km: 20:10 · 4:02 per km', '10 km: 42:00 · 4:12 per km']);
});

test('a Retry button says what it retries, and keeps its plain word when it is the only one', async () => {
  await render(dom.h('div', null, dom.h(InlineRetry, { message: 'a', onRetry: () => {}, what: 'streaks' }), dom.h(InlineRetry, { message: 'b', onRetry: () => {} })));
  const buttons = [...root().querySelectorAll('button')];
  assert.deepEqual(buttons.map((b) => b.getAttribute('aria-label')), ['Retry streaks', null]);
  assert.deepEqual(buttons.map((b) => b.textContent), ['Retry', 'Retry']);
});

test('the spoken builders join what is shown, in order, skipping what is not', () => {
  assert.equal(spokenRow('Waist', '81 cm'), 'Waist: 81 cm');
  assert.equal(spokenCard('Squat: Intermediate', null, '3 readings.', false, ''), 'Squat: Intermediate. 3 readings.');
  assert.equal(retryLabel('volume records'), 'Retry volume records');
});

// What the rendered tests above cannot reach: the screens themselves need the whole app's providers. These pin that each
// one uses the pieces, with its own label.
const screen = (file: string) => readFileSync(new URL(`../src/features/trials/screens/${file}TrialScreen.tsx`, import.meta.url), 'utf8');
test('the cards of the audit’s list carry one label each, and the rows use SpokenRow', () => {
  for (const file of ['StrengthLevels', 'Streaks', 'SleepRegularity', 'BehaviourInsights', 'YourMonth'])
    assert.match(screen(file), /<Card[^>]*accessible[\s\S]*?accessibilityLabel=\{spokenCard\(/, file);
  for (const file of ['TapeMeasurements', 'SelfExperiment']) assert.match(screen(file), /accessible\s+accessibilityLabel=\{spokenCard\(/, file);
  for (const file of ['MovementBalance', 'ProteinByMeal', 'PlateLoader']) assert.match(screen(file), /<SpokenRow /, file);
});

test('Self-experiments names the experiment on its buttons, and the Friends’ PR wall can go back to All', () => {
  const text = screen('SelfExperiment');
  assert.match(text, /'Clear experiment'/);
  assert.match(text, /title="Restart experiment from today"/);
  assert.match(screen('FriendPrWall'), /<ChipPicker[\s\S]*?clearable[\s\S]*?\/>/);
});
