// The Android channel a health alert ("Possible fever") posts to (#4803).
//
// A health inference must not read out on a locked screen, so the channel is private: the lock
// screen shows Android's own hidden-content line, and the text shows after unlock. A channel's
// lock-screen setting cannot be changed once the channel exists, so the private one has its own id
// and the first one (default visibility) is deleted when the new one is made.
export const HEALTH_ALERT_CHANNEL_ID = 'health-alerts-private';
export const OLD_HEALTH_ALERT_CHANNEL_ID = 'health-alerts';

type Levels = { HIGH: number };
type Visibility = { PRIVATE: number };

export function healthAlertChannel(importance: Levels, visibility: Visibility) {
  return {
    id: HEALTH_ALERT_CHANNEL_ID,
    config: {
      name: 'Health alerts',
      importance: importance.HIGH,
      lockscreenVisibility: visibility.PRIVATE,
      sound: 'default',
      vibrationPattern: [0, 250, 150, 250],
    },
  };
}
