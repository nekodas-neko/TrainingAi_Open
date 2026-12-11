import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// #4572 items 6 and 7: the Coach box's placeholder, and "Live workout status" drawn as the
// information it is rather than a settings row with nothing to set.
const read = (path: string) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the shared composer holds no Coach wording; the Coach composer passes its own', async () => {
  const shared = await read('shared/ui/ChatComposer.tsx');
  assert.doesNotMatch(shared, /Tell me what you want to change/);
  assert.match(shared, /placeholder=\{placeholder\}/);
  const coach = await read('features/coach/components/CoachComposer.tsx');
  assert.match(coach, /placeholder="Ask or tell me anything about your training…"/);
});

test('Live workout status is a muted caption under the switches, not a list row', async () => {
  const src = await read('features/settings/screens/SettingsScreen.tsx');
  assert.doesNotMatch(src, /<ListRow/);
  const card = src.slice(src.indexOf('Preferences'));
  const switches = Math.max(card.indexOf('<ReminderPreferenceSwitch'), card.indexOf('<HealthAlertsSetting'));
  const caption = card.indexOf('Live workout status');
  assert.ok(switches > 0 && caption > switches);
  assert.match(card, /<AppText variant="caption" tone="muted">\s*Live workout status/);
});
