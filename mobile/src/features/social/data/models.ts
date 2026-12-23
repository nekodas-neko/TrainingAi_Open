import { plural } from '@trainingai/shared/format/plural';
import { formatLifetimeVolume, formatVolumeKg } from '@trainingai/shared/format/number';
import { formatLoadKg } from '@trainingai/shared/format/units';
import { z } from 'zod';
import { isMarked } from '../../../core/sync/marked-answer.ts';
import { titleName } from '../../rewards/data/view.ts';
export const userSchema = z.object({
  id: z.string(),
  displayName: z.string().nullable(),
  name: z.string().nullable(),
  avatar: z.string().nullable(),
  friendCode: z.string().nullable(),
  equippedTitle: z.string().nullable(),
});
export const friendshipSchema = z.object({
  id: z.uuid(),
  requesterId: z.string(),
  addresseeId: z.string(),
  status: z.enum(['pending', 'accepted']),
  createdAt: z.string(),
  updatedAt: z.string(),
  otherUser: userSchema,
});
export type Friendship = z.infer<typeof friendshipSchema>;
export const friendsSpec = {
  path: '/api/friends',
  ttl: 300000,
  schema: z.object({ friendships: z.array(friendshipSchema) }),
};
// Each friend is sent once in `users` and events refer to them by id; an event's own `avatar` is
// null from the server since then. `users` defaults to empty so a feed cached before it still reads.
const feedUserSchema = z.object({
  displayName: z.string(),
  avatar: z.string().nullable(),
  equippedTitle: z.string().nullable(),
});
export type FeedUser = z.infer<typeof feedUserSchema>;
export const feedSpec = {
  path: '/api/friends/feed',
  ttl: 60000,
  schema: z.object({
    users: z.record(z.string(), feedUserSchema).default({}),
    events: z.array(
      z.object({
        type: z.enum(['pr', 'level_up', 'achievement', 'season_badge']),
        userId: z.string(),
        displayName: z.string(),
        avatar: z.string().nullable(),
        equippedTitle: z.string().nullable(),
        occurredAt: z.string(),
        payload: z
          .object({
            exerciseName: z.string().optional(),
            weightKg: z.number().optional(),
            achievementName: z.string().optional(),
            level: z.number().optional(),
            xpReward: z.number().optional(),
            seasonLabel: z.string().optional(),
            badgeLabel: z.string().optional(),
          })
          .passthrough(),
        // #4680: the row the event comes from, which a reaction names. Newer servers only.
        eventKind: z.enum(['pr', 'session']).optional(),
        eventId: z.string().optional(),
      }),
    ),
  }),
};
const count = z.number().finite().nonnegative();
export const leaderboardSpec = {
  path: '/api/friends/leaderboard',
  ttl: 60000,
  schema: z.object({
    entries: z.array(
      z.object({
        userId: z.string(),
        displayName: z.string(),
        avatar: z.string().nullable(),
        equippedTitle: z.string().nullable(),
        isSelf: z.boolean(),
        weeklySessions: count,
        weeklyVolumeKg: z.number().finite(),
        weeklyStreak: count,
        allTimeSessions: count,
        allTimeVolumeKg: z.number().finite(),
        allTimeStreak: count,
        // #4635: newer servers only; optional so an older server's response still parses.
        currentStreak: count.optional(),
        lastTrainedDate: z.string().nullable().optional(),
      }),
    ),
  }),
};
export type LeaderboardEntry = z.infer<typeof leaderboardSpec.schema>['entries'][number];
export type Period = 'weekly' | 'alltime';
export type Metric = 'sessions' | 'volume' | 'streak';
export function rankValue(entry: LeaderboardEntry, period: Period, metric: Metric) {
  if (metric === 'volume') {
    return period === 'weekly' ? entry.weeklyVolumeKg : entry.allTimeVolumeKg;
  }
  if (metric === 'streak') {
    // "This week" is the streak running now (#5036); -1 when an older server does not say.
    return period === 'weekly' ? (entry.currentStreak ?? -1) : entry.allTimeStreak;
  }
  return period === 'weekly' ? entry.weeklySessions : entry.allTimeSessions;
}
export function rankLabel(value: number, period: Period, metric: Metric) {
  return metric === 'volume'
    ? period === 'weekly'
      ? formatVolumeKg(value)
      : formatLifetimeVolume(value)
    : metric === 'streak'
      ? value < 0
        ? '—'
        : plural(value, 'day', 'days')
      : String(value);
}
export function pendingRequests(rows: Friendship[]) {
  const valid = rows.filter(
    (row) => row.status === 'pending' && row.requesterId !== row.addresseeId,
  );
  return {
    incoming: valid.filter((row) => row.otherUser.id !== row.addresseeId),
    outgoing: valid.filter((row) => row.otherUser.id === row.addresseeId),
  };
}
export function friendName(row: Friendship) {
  return row.otherUser.displayName ?? row.otherUser.name ?? 'Friend';
}
export const achievementSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  icon: z.string(),
  category: z.string(),
  xpReward: count,
  unlocked: z.boolean(),
  progress: z.number(),
  goal: count,
  current: z.number(),
});
export const friendProfileSpec = (id: string) => ({
  path: `/api/profile/${z.uuid().parse(id)}`,
  ttl: 60000,
  cache: () => false,
  // The trophies were judged without a read (#4553): such an answer never replaces a good copy of this
  // profile held for under half an hour. The profile is never saved, so only the one on screen is held.
  degraded: isMarked,
  schema: z.object({
    // Present only when a read was lost.
    degraded: z.array(z.string()).optional(),
    id: z.string(),
    displayName: z.string().nullable(),
    name: z.string().nullable(),
    avatar: z.string().nullable(),
    friendCode: z.string().nullable(),
    equippedTitle: z.string().nullable(),
    level: count,
    levelLabel: z.string(),
    xp: count,
    currentLevelXp: count,
    nextLevelXp: count,
    lifetimeSessions: count,
    lifetimeVolumeKg: count,
    bestStreak: count,
    totalDistanceKm: count,
    trophyCase: z.array(z.string()),
    unlockedAchievementIds: z.array(z.string()),
    achievements: z.array(achievementSchema),
  }),
});
export function titleLabel(key: string | null | undefined) {
  return titleName(key);
}
export function feedText(event: z.infer<typeof feedSpec.schema>['events'][number]) {
  const p = event.payload;
  if (event.type === 'pr') {
    return `Hit a new PR on ${p.exerciseName ?? 'an exercise'}${p.weightKg == null ? '' : ` — ${formatLoadKg(p.weightKg)}`}`;
  }
  if (event.type === 'level_up') {
    return `Reached level ${p.level ?? '—'}`;
  }
  if (event.type === 'season_badge') {
    return `${p.badgeLabel ?? 'Season badge'}${p.seasonLabel ? ` · ${p.seasonLabel}` : ''}`;
  }
  return p.achievementName ?? 'Completed a workout';
}
