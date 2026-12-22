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
      sound: 'default' as string | null,
      vibrationPattern: [0, 250, 150, 250],
    },
  };
}

type OldChannel = { importance?: number | null; sound?: string | null } | null | undefined;

/**
 * The new channel takes the person's own importance and sound from the first one when it still
 * exists (#4805), so someone who muted or quietened health alerts does not get loud ones after the
 * update. Only the lock-screen setting changes.
 */
export function withOldSettings<T extends { importance: number; sound: string | null }>(config: T, old: OldChannel): T {
  if (!old) return config;
  return {
    ...config,
    ...(typeof old.importance === 'number' ? { importance: old.importance } : {}),
    ...(old.sound !== undefined ? { sound: old.sound } : {}),
  };
}
