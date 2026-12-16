import type { ComponentType, CSSProperties } from 'react'
import {
  Swords, Shield, Rocket, Dumbbell, Crown, Trophy, Zap, Diamond,
  Sunrise, Moon, CheckCircle2, Bed, CalendarCheck, Activity, Star,
} from 'lucide-react'
import type { AchievementResult } from '@trainingai/shared/types/achievement'
import { TITLE_CATALOGUE } from '../achievement-display'

export type LucideIconType = ComponentType<{ className?: string; style?: CSSProperties }>

export interface Friendship {
  id: string
  requesterId: string
  addresseeId: string
  status: 'pending' | 'accepted'
  createdAt: string
  updatedAt: string
  otherUser: {
    id: string
    displayName: string | null
    name: string | null
    avatar: string | null
    friendCode: string | null
    equippedTitle: string | null
  }
}

/** One friend as the feed shows them, sent once per response in `FeedResponse.users`. */
export interface FeedUser {
  displayName: string
  avatar: string | null
  equippedTitle: string | null
}

export interface FeedEvent {
  type: 'pr' | 'level_up' | 'achievement' | 'season_badge'
  /** Key into `FeedResponse.users`. */
  userId: string
  displayName: string
  /**
   * Always null from the server since the avatar moved to `FeedResponse.users`; the field stays so
   * a client built before that still parses the response. Readers take the avatar from `users`,
   * falling back to this only for a response cached before the change.
   */
  avatar: string | null
  equippedTitle: string | null
  payload: {
    exerciseName?: string
    weightKg?: number
    achievementId?: string
    achievementName?: string
    xpReward?: number
    level?: number
    seasonLabel?: string
    badgeLabel?: string
  }
  occurredAt: string
  /**
   * Which row this event is derived from, for a reaction to name it (#4680): `pr` is a
   * `personal_records` row, `session` a finished `workout_sessions` row. Absent on an event with no
   * such row, and on a feed from a server older than this field.
   */
  eventKind?: 'pr' | 'session'
  eventId?: string
}

/** `GET /api/friends/feed`. Each friend appears once in `users`; events refer to them by id. */
export interface FeedResponse {
  events: FeedEvent[]
  users: Record<string, FeedUser>
}

/** `GET /api/friends/leaderboard`: the whole answer, so a key added beside `entries` fails the route's typecheck. */
export interface LeaderboardResponse {
  entries: LeaderboardEntry[]
}

export interface LeaderboardEntry {
  userId: string
  displayName: string
  avatar: string | null
  equippedTitle: string | null
  isSelf: boolean
  weeklySessions: number
  weeklyVolumeKg: number
  weeklyStreak: number
  allTimeSessions: number
  allTimeVolumeKg: number
  allTimeStreak: number
  /** #4635 — the streak running up to today (Home's count), in this user's own timezone. */
  currentStreak: number
  /** #4635 — this user's local date (YYYY-MM-DD) of their latest finished session, or null. */
  lastTrainedDate: string | null
}

export interface PublicProfile {
  id: string
  displayName: string | null
  name: string | null
  avatar: string | null
  friendCode: string | null
  equippedTitle: string | null
  level: number
  levelLabel: string
  xp: number
  currentLevelXp: number
  nextLevelXp: number
  lifetimeSessions: number
  lifetimeVolumeKg: number
  bestStreak: number
  totalDistanceKm: number
  trophyCase: string[]
  unlockedAchievementIds: string[]
  achievements: AchievementResult[]
  /** Which part of the achievement read failed; sent only when something did. */
  degraded?: string[]
}

export interface Season {
  id: string
  label: string
  startDate: string
  endDate: string
  result?: {
    rank: number
    sessions: number
    volumeKg: number
    badgeLabel: 'Gold' | 'Silver' | 'Bronze'
  }
}

export interface TitleDef {
  display: string
  Icon: LucideIconType
  unlockedBy: string
}

const TITLE_ICONS: Record<string, LucideIconType> = {
  iron_will: Swords, unbroken: Shield, powerhouse: Rocket, iron_beast: Dumbbell,
  the_veteran: Crown, century_club: Trophy, set_machine: Zap, pr_machine: Diamond,
  dawn_warrior: Sunrise, ghost: Moon, macro_master: CheckCircle2, well_rested: Bed,
  relentless: CalendarCheck, road_runner: Activity, ultramarathon: Activity, built_different: Star,
}

// Display names and unlock rules are the shared catalogue; the web adds its icons.
export const TITLES: Record<string, TitleDef> = Object.fromEntries(
  Object.entries(TITLE_CATALOGUE).map(([id, def]) => [id, { ...def, Icon: TITLE_ICONS[id] }]),
)

// ── Friends' challenges (#4694) ─────────────────────────────────────────────────

/** Where a person stands in a challenge. Only the first two ever show on a scoreboard. */
export type ChallengeMemberState = 'invited' | 'accepted'

/** One challenge in `GET /api/friends/challenges`: enough to draw a row, no figures. */
export interface FriendChallengeSummary {
  id: string
  metric: 'sessions' | 'volume'
  /** `compete` is a challenge with a scoreboard; `team` is a team week (#4718). */
  mode: 'compete' | 'team'
  /** A team week's shared target (sessions, or kg); `null` for a compete challenge. */
  target: number | null
  /** Local dates, `YYYY-MM-DD`: seven days, both ends included. */
  startsOn: string
  endsOn: string
  /** The viewer's own place: an invite to answer, or a challenge they are in. */
  myState: ChallengeMemberState
  /** Over, by the viewer's own calendar. */
  finished: boolean
  /** Null when the viewer is not the creator and no longer the creator's friend. */
  creatorId: string | null
  creatorName: string
  isCreator: boolean
  /** People still in it who the viewer can see (themselves included). */
  memberCount: number
}

export interface FriendChallengeList {
  /** Invites waiting on the viewer, challenges running, and the last few that ended. */
  challenges: FriendChallengeSummary[]
  asOf: string
}

export interface ChallengeScoreRow {
  userId: string
  name: string
  isMe: boolean
  state: ChallengeMemberState
  /** The one figure for this challenge's metric; `null` until the person has accepted. */
  score: number | null
}

/** `GET /api/friends/challenges?id=` for a compete challenge. Rows are highest first; ties share a `rank`. */
export interface FriendChallengeScoreboard {
  challenge: FriendChallengeSummary
  rows: Array<ChallengeScoreRow & { rank: number | null }>
  asOf: string
}

/** The same read for a team week (#4718): the group total against the target, and nothing about any
 *  one person. There is no `rows`, so no name, rank or per-person figure can be in it. */
export interface TeamWeekScoreboard {
  challenge: FriendChallengeSummary
  total: number
  target: number
  reached: boolean
  /** Days still to train, today included; 0 once it is over. */
  daysLeft: number
  /** Accepted members, the viewer included. */
  memberCount: number
  asOf: string
}
