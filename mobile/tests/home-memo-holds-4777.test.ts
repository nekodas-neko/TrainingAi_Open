import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// #4777 item 4: the memo on Home's widgets, timeline rows and the rep counter only holds when the
// props they get are the same between renders. Each check reads the source that decides it, the
// way tab-memo-4708 does, because the screens need the native layer to mount.
const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('HomeWidget, TimelineRow and RepCounter are memoised', () => {
  assert.match(read('features/home/components/HomeWidgets.tsx'), /export const HomeWidget = memo\(HomeWidgetImpl\)/);
  assert.match(read('shared/ui/TimelineRow.tsx'), /export const TimelineRow = memo\(TimelineRowImpl\)/);
  assert.match(read('shared/ui/RepCounter.tsx'), /export const RepCounter = memo\(RepCounterImpl\)/);
});

test('Home passes HomeWidget and HomeSection callbacks that keep their identity', () => {
  const home = read('features/home/screens/HomeScreen.tsx');
  const widget = home.slice(home.indexOf('<HomeWidget'), home.indexOf('</HomeSection>'));
  const section = home.slice(home.indexOf('<HomeSection'), home.indexOf('<HomeRecommendation'));
  for (const [name, props] of [['HomeWidget', widget], ['HomeSection', section]]) {
    assert.doesNotMatch(props, /=\{\s*\(\)\s*=>/, `${name} takes no inline arrow`);
  }
  assert.match(home, /const startEditing = useCallback\(/);
  assert.match(home, /const openMorning = useCallback\(/);
  assert.match(home, /const openRecommendedReadiness = useCallback\(/);
});

test('a timeline row gets a stable onPress and memoised metrics', () => {
  const src = read('features/home/components/HomeTimeline.tsx');
  assert.match(src, /const TimelineEventRow = memo\(/);
  assert.match(src, /const selectEvent = useCallback\(/);
  assert.match(src, /const rows = useMemo\(/);
  const list = src.slice(src.indexOf('{rows.map('), src.indexOf('<Sheet'));
  assert.doesNotMatch(list, /\.map\(\(metric/, 'metrics are not mapped in the list render');
  assert.doesNotMatch(list, /onPress=\{\(\)/, 'the row takes no inline onPress');
});

test('the set card hands the rep counter a stable onChange', () => {
  const src = read('features/workouts/components/SetEntry.tsx');
  assert.match(src, /const updateReps = useCallback\(/);
  assert.match(src, /onChange=\{updateReps\}/);
});
