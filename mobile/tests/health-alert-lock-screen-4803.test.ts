import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  HEALTH_ALERT_CHANNEL_ID,
  OLD_HEALTH_ALERT_CHANNEL_ID,
  healthAlertChannel,
} from '../src/integrations/notifications/health-alert-channel.ts';

// Stand-in enum values; the real ones come from expo-notifications at run time.
const IMPORTANCE = { HIGH: 4 };
const VISIBILITY = { PRIVATE: 2 };

test('the health alert channel is created private on the lock screen', () => {
  const { id, config } = healthAlertChannel(IMPORTANCE, VISIBILITY);
  assert.equal(id, HEALTH_ALERT_CHANNEL_ID);
  assert.equal(config.lockscreenVisibility, VISIBILITY.PRIVATE);
  assert.equal(config.importance, IMPORTANCE.HIGH);
});

test('it is a new channel, because Android will not change an existing one', () => {
  assert.notEqual(HEALTH_ALERT_CHANNEL_ID, OLD_HEALTH_ALERT_CHANNEL_ID);
});

test('healthAlert makes that channel, deletes the first one, and posts to the new one', () => {
  const src = readFileSync(
    new URL('../src/integrations/notifications/platform.native.ts', import.meta.url),
    'utf8',
  );
  const body = src.slice(src.indexOf('export async function healthAlert'));
  assert.match(body, /healthAlertChannel\(\s*notifications\.AndroidImportance,\s*notifications\.AndroidNotificationVisibility/);
  assert.match(body, /setNotificationChannelAsync\(channel\.id, withOldSettings\(channel\.config, first\)\)/);
  assert.match(body, /deleteNotificationChannelAsync\(OLD_HEALTH_ALERT_CHANNEL_ID\)/);
  assert.match(body, /channelId: HEALTH_ALERT_CHANNEL_ID/);
  assert.doesNotMatch(body, /channelId: 'health-alerts'/);
});

test('the workout status notification is left as it is, public on the lock screen', () => {
  const kt = readFileSync(
    new URL('../modules/workout-status/android/src/main/java/expo/modules/workoutstatus/WorkoutStatusNotifier.kt', import.meta.url),
    'utf8',
  );
  assert.match(kt, /VISIBILITY_PUBLIC/);
});

test('the new channel keeps the importance and sound the person set on the first one (#4805)', async () => {
  const { withOldSettings } = await import('../src/integrations/notifications/health-alert-channel.ts');
  const { config } = healthAlertChannel(IMPORTANCE, VISIBILITY);
  assert.deepEqual(withOldSettings(config, null), config, 'no first channel: the defaults');
  const muted = withOldSettings(config, { importance: 2, sound: null });
  assert.equal(muted.importance, 2);
  assert.equal(muted.sound, null);
  assert.equal(muted.lockscreenVisibility, VISIBILITY.PRIVATE, 'the lock-screen setting is always private');
  const src = readFileSync(new URL('../src/integrations/notifications/platform.native.ts', import.meta.url), 'utf8');
  assert.match(src, /if \(first\) \{\s*void notifications\.deleteNotificationChannelAsync/);
});
