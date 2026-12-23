import { requireOptionalNativeModule } from 'expo';
import { AppState, Platform } from 'react-native';
import { inPictureInPicture } from '../feedback/beep';
import { feedback, restFeedback } from '../feedback/haptics';
import { restSoundSource } from '../feedback/rest-cue';
import { ESTIMATE_ACTION_IDS } from '../../features/meal-plans/data/estimated-meals';
import {
  ALERT_OWNER,
  HEALTH_ALERT_TARGET,
  isRoutableAlert,
  isSchedulerAlert,
  alertSignature,
  type Alert,
} from '../../features/platform/data/models';
import { removeOldAppChannels } from './old-app-channels';
import {
  HEALTH_ALERT_CHANNEL_ID,
  OLD_HEALTH_ALERT_CHANNEL_ID,
  healthAlertChannel,
  withOldSettings,
} from './health-alert-channel';
import { reportError } from '../../core/reporting/index';
function alertsAvailable() {
  return !!requireOptionalNativeModule('ExpoNotificationScheduler');
}
const MEAL_ESTIMATE_CATEGORY = 'meal-estimate';
let initialized: Promise<typeof import('expo-notifications')> | null = null;
async function sdk() {
  if (!alertsAvailable()) {
    reportError(new Error('ExpoNotificationScheduler is missing from this install'));
    throw new Error('Alerts are not available on this install. Update the app to the latest version.');
  }
  return (initialized ??= (async () => {
    const notifications = await import('expo-notifications');
    if (Platform.OS === 'android') {
      await notifications.setNotificationChannelAsync('training-timers', {
        name: 'Workout & walk timers',
        importance: notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 250, 150, 250],
      });
      await notifications.setNotificationChannelAsync('training-reminders', {
        name: 'Training reminders',
        importance: notifications.AndroidImportance.DEFAULT,
        sound: 'default',
      });
      // The Capacitor app's channels, left behind by the install over it (#3728). Not awaited: a
      // slow or failed delete must not hold up the rest and walk alarms.
      void removeOldAppChannels({
        applicationId: requireOptionalNativeModule<{ applicationId: string }>('ExpoApplication')
          ?.applicationId,
        list: () => notifications.getNotificationChannelsAsync(),
        remove: (id) => notifications.deleteNotificationChannelAsync(id),
      });
    }
    // The three answers a meal reminder carries (#2123). They open the app: an action that does
    // not is delivered only while the app's process is alive, and a tap on a dead one would be
    // lost, so the answer is made as the app starts instead.
    // A failure here must not take the rest and walk alarms down with it.
    await notifications.setNotificationCategoryAsync(MEAL_ESTIMATE_CATEGORY, [
      {
        identifier: ESTIMATE_ACTION_IDS.ate,
        buttonTitle: 'I ate this',
        options: { opensAppToForeground: true },
      },
      {
        identifier: ESTIMATE_ACTION_IDS.else,
        buttonTitle: 'Something else',
        options: { opensAppToForeground: true },
      },
      {
        identifier: ESTIMATE_ACTION_IDS.skipped,
        buttonTitle: 'Skipped',
        options: { opensAppToForeground: true },
      },
    ]).catch(() => undefined);
    notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const ours = notification.request.content.data?.owner === ALERT_OWNER;
        const rest = ours && notification.request.identifier.includes(':rest:');
        const foregroundRest = rest && AppState.currentState === 'active';
        // On screen, the app's own beep is the rest's one sound (#3110): the channel's follows the
        // ringer and would be a second sound, or the only one and silent on vibrate.
        const source = restSoundSource(
          AppState.currentState === 'active'
            ? 'foreground'
            : inPictureInPicture()
              ? 'pip'
              : 'background',
          true,
        );
        return {
          shouldPlaySound: ours && (!rest || source === 'channel'),
          shouldSetBadge: false,
          shouldShowBanner: !foregroundRest,
          shouldShowList: !foregroundRest,
        };
      },
    });
    notifications.addNotificationReceivedListener((notification) => {
      if (
        AppState.currentState === 'active' &&
        notification.request.content.data?.owner === ALERT_OWNER &&
        ['workout', 'walk'].includes(String(notification.request.content.data?.target))
      ) {
        const restCueId = notification.request.content.data?.restCueId;
        if (typeof restCueId === 'string') restFeedback(restCueId);
        else feedback('success', true);
      }
    });
    return notifications;
  })());
}
export async function alertPermission(request = false) {
  if (!alertsAvailable()) {
    if (request) await sdk();
    return false;
  }
  const notifications = await sdk();
  const permission = request
    ? await notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      })
    : await notifications.getPermissionsAsync();
  return (
    permission.granted ||
    permission.ios?.status === notifications.IosAuthorizationStatus.PROVISIONAL
  );
}
/** False once Android will no longer show the prompt, so a denial is not asked about again. */
export async function alertPermissionAskable() {
  if (!alertsAvailable()) return false;
  const notifications = await sdk();
  return (await notifications.getPermissionsAsync()).canAskAgain !== false;
}
export const nativeAlerts = {
  async list() {
    if (!alertsAvailable()) return [];
    const notifications = await sdk();
    const [pending, presented] = await Promise.all([
      notifications.getAllScheduledNotificationsAsync(),
      notifications.getPresentedNotificationsAsync(),
    ]);
    const pendingIds = new Set(pending.map((row) => row.identifier));
    return [
      ...pending,
      ...presented
        .map((row) => row.request)
        .filter((row) => !pendingIds.has(row.identifier)),
    ]
      .filter((row) => isSchedulerAlert(row.content.data))
      .map((row) => ({
        id: row.identifier,
        signature: String(row.content.data?.signature ?? ''),
      }));
  },
  async cancel(id: string) {
    if (alertsAvailable()) {
      const notifications = await sdk();
      await notifications.cancelScheduledNotificationAsync(id);
      await notifications.dismissNotificationAsync(id);
    }
  },
  async schedule(alert: Alert) {
    const notifications = await sdk();
    // A workout's or walk's timed cue is a timer; a dated reminder (a meal estimate, a supplement,
    // a meal group, the day review) is a reminder, on the quieter channel (#3653).
    const timer =
      'at' in alert.trigger &&
      !alert.mealEstimate &&
      (alert.target === 'workout' || alert.target === 'walk');
    const channelId = timer ? 'training-timers' : 'training-reminders';
    if ('at' in alert.trigger && alert.trigger.at <= Date.now()) return;
    const trigger: import('expo-notifications').NotificationTriggerInput =
      'at' in alert.trigger
        ? {
            type: notifications.SchedulableTriggerInputTypes.DATE,
            date: new Date(alert.trigger.at),
            channelId,
          }
        : alert.trigger.weekday !== undefined
          ? {
              type: notifications.SchedulableTriggerInputTypes.WEEKLY,
              weekday: alert.trigger.weekday + 1,
              hour: alert.trigger.hour,
              minute: alert.trigger.minute,
              channelId,
            }
          : {
              type: notifications.SchedulableTriggerInputTypes.DAILY,
              hour: alert.trigger.hour,
              minute: alert.trigger.minute,
              channelId,
            };
    await notifications.scheduleNotificationAsync({
      identifier: alert.id,
      content: {
        title: alert.title,
        body: alert.body,
        sound: 'default',
        ...(alert.mealEstimate ? { categoryIdentifier: MEAL_ESTIMATE_CATEGORY } : {}),
        data: {
          owner: ALERT_OWNER,
          scope: alert.scope,
          target: alert.target,
          recordId: alert.recordId ?? null,
          restCueId: alert.restCueId ?? null,
          date: alert.date ?? null,
          mealEstimate: alert.mealEstimate ?? null,
          signature: alertSignature(alert),
        },
      },
      trigger,
    });
  },
};
export async function observeAlerts(onOpen: (data: Record<string, unknown>) => void) {
  if (!alertsAvailable()) return () => {};
  const notifications = await sdk();
  const opened = new Set<string>();
  function handle(response: import('expo-notifications').NotificationResponse | null) {
    const data = response?.notification.request.content.data;
    if (!response || !isRoutableAlert(data)) return;
    const id = `${response.notification.request.identifier}:${response.notification.date}`;
    if (opened.has(id)) return;
    opened.add(id);
    onOpen({ ...data, responseId: id, actionIdentifier: response.actionIdentifier });
    void notifications.clearLastNotificationResponseAsync().catch(() => {});
  }
  handle(await notifications.getLastNotificationResponseAsync());
  const listener = notifications.addNotificationResponseReceivedListener(handle);
  return () => listener.remove();
}
/**
 * A one-off device alert, shown now, such as the strap's low battery (#3066). Never asks for the
 * permission: without it the Devices screen still shows the level.
 */
export async function deviceAlert(title: string, body: string) {
  if (!(await alertPermission(false))) return;
  const notifications = await sdk();
  if (Platform.OS === 'android')
    await notifications.setNotificationChannelAsync('device-alerts', {
      name: 'Device battery',
      importance: notifications.AndroidImportance.DEFAULT,
      sound: 'default',
    });
  await notifications.scheduleNotificationAsync({
    content: { title, body, sound: 'default' },
    trigger: Platform.OS === 'android' ? { channelId: 'device-alerts' } : null,
  });
}

/**
 * A health anomaly alert (illness, high stress, low readiness), shown now (#2843). Not one of the
 * scheduler's alerts, so reconciling the planned ones never cancels it. True once it was posted;
 * false when notifications are off, so the caller does not count it as sent.
 */
export async function healthAlert(type: string, title: string, body: string, scope?: string) {
  if (!(await alertPermission(false))) return false;
  const notifications = await sdk();
  if (Platform.OS === 'android') {
    // Private on the lock screen (#4803). The first channel kept the default and Android will not
    // change that on an existing channel, so it is replaced; a failed delete changes nothing.
    const channel = healthAlertChannel(
      notifications.AndroidImportance,
      notifications.AndroidNotificationVisibility,
    );
    // The person's own importance and sound on the first channel carry over (#4805); it is deleted
    // only while it still exists, so later alerts skip the delete.
    const first = await notifications.getNotificationChannelAsync(OLD_HEALTH_ALERT_CHANNEL_ID).catch(() => null);
    await notifications.setNotificationChannelAsync(channel.id, withOldSettings(channel.config, first));
    if (first) {
      void notifications.deleteNotificationChannelAsync(OLD_HEALTH_ALERT_CHANNEL_ID).catch(() => {});
    }
  }
  await notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      sound: 'default',
      // Deliberately no `owner`: `nativeAlerts.list()` returns every owned notification and the
      // scheduler cancels what it did not plan. `healthAlert` routes the tap to `observeAlerts`,
      // and `scope` lets it open only for the account that was signed in when it was posted.
      data: { healthAlert: type, scope, target: HEALTH_ALERT_TARGET },
    },
    trigger: Platform.OS === 'android' ? { channelId: HEALTH_ALERT_CHANNEL_ID } : null,
  });
  return true;
}
