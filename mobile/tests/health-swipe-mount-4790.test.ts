import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { healthViewSpecs, preloadHealthView } from '../src/features/health/data/pull-refresh.ts';

// #4790 item 2.2: approaching a neighbour panel starts its reads and nothing else; the panel mounts
// when the swipe settles. The pager's scroll listener fires on every frame, so the reads are asked
// for once per panel and day.
const today = '2026-01-14';
const fake = () => {
  const loaded: string[] = [];
  return { loaded, resources: { load: async (spec: { path: string }) => void loaded.push(spec.path) } };
};

test('approaching a panel loads the reads its first paint waits on, once', () => {
  const { loaded, resources } = fake();
  const asked = new Set<string>();
  for (let frame = 0; frame < 30; frame++) preloadHealthView(resources as never, 'body', today, asked);
  assert.deepEqual(loaded, healthViewSpecs('body', today).map((spec) => spec.path));
});

test('each panel and each new day asks again, a missing store asks nothing', () => {
  const { loaded, resources } = fake();
  const asked = new Set<string>();
  preloadHealthView(resources as never, 'body', today, asked);
  preloadHealthView(resources as never, 'progress', today, asked);
  preloadHealthView(resources as never, 'body', '2026-01-15', asked);
  const once = (day: string, view: 'body' | 'progress') => healthViewSpecs(view, day).length;
  assert.equal(loaded.length, once(today, 'body') + once(today, 'progress') + once('2026-01-15', 'body'));
  preloadHealthView(null, 'training', today, asked);
  assert.ok(!asked.has(`training:${today}`));
});

test('the Health screen no longer mounts a panel on approach', () => {
  const src = readFileSync(new URL('../src/features/health/screens/HealthScreen.tsx', import.meta.url), 'utf8');
  assert.match(src, /onApproach=\{approach\}/);
  assert.match(src, /preloadHealthView\(resources,/);
  const at = src.indexOf('const approach = useCallback(');
  assert.doesNotMatch(src.slice(at, src.indexOf(');', at)), /setVisited/);
  // The settle still mounts it: the carousel's onSelect and the tab effect.
  assert.match(src, /onSelect=\{\(id\) => \{[^}]*setVisited/s);
});

test('a panel not yet built shows the first-paint cards while it slides in, not a blank page', () => {
  const src = readFileSync(new URL('../src/features/health/screens/HealthScreen.tsx', import.meta.url), 'utf8');
  assert.match(src, /!visited\.has\(panel\.id\) \? \(\s*<HealthViewPlaceholder view=\{panel\.id\} \/>/);
  const ready = readFileSync(new URL('../src/features/health/components/HealthViewReady.tsx', import.meta.url), 'utf8');
  // One set of cards for both: the first paint returns the same component.
  assert.match(ready, /return <HealthViewPlaceholder view=\{view\} \/>;/);
  assert.match(ready, /export function HealthViewPlaceholder/);
});
