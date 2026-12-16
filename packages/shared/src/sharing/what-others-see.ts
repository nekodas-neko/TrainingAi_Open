import type { SharedMeal, SharedMealIngredient } from '../nutrition/label-payload'
import type { FeedEvent, LeaderboardEntry, PublicProfile } from '../types/friends'
import type { AssignedProgramSummary, ReceivedProgramAssignment, TrainerCounterparty } from '../types/trainer'

/**
 * What crosses from one account to another (#4840): the one description of the fields each friend read and each trainer
 * read returns, with a plain word for what each field tells the other person. The "Who sees what" page reads its lists
 * from here instead of keeping its own copy of what a route sends, so the page cannot say less than the route does.
 *
 * A field maps to a plain label ("sessions", "best lifts"), or to `null` when it only says who someone is (an id, a name,
 * an avatar) and is not a figure. The maps are `Record<keyof Type, …>`, so a field added to the type a route returns
 * does not compile until it is listed here and given a label. The two reads whose shape is built in the route itself
 * (a friend's lifts, a friend's saved meals) are checked at runtime by `app/api/friends/__tests__/what-others-see-4840.test.ts`,
 * which calls the real routes and fails if their answer gains a field this file does not list.
 */
export type Label = string | null
type Fields<T> = { [K in keyof T]-?: Label }

/** A friend's whole-account figures: the leaderboard entry every accepted friend is shown for you. */
export const LEADERBOARD_FIELDS = {
  userId: null,
  displayName: null,
  avatar: null,
  equippedTitle: null,
  isSelf: null,
  weeklySessions: 'sessions',
  weeklyVolumeKg: 'volume',
  weeklyStreak: 'streak',
  allTimeSessions: 'sessions',
  allTimeVolumeKg: 'volume',
  allTimeStreak: 'streak',
  currentStreak: 'streak',
  lastTrainedDate: 'the day you last trained',
} as const satisfies Fields<LeaderboardEntry>

/** An item in a friend's feed: a record, a level-up, an achievement or a season badge. */
export const FEED_EVENT_FIELDS = {
  type: null,
  userId: null,
  displayName: null,
  avatar: null,
  equippedTitle: null,
  payload: 'records',
  occurredAt: null,
  eventKind: null,
  eventId: null,
} as const satisfies Fields<FeedEvent>

export const FEED_PAYLOAD_FIELDS = {
  exerciseName: 'records',
  weightKg: 'records',
  achievementId: 'achievements',
  achievementName: 'achievements',
  xpReward: 'level',
  level: 'level',
  seasonLabel: 'season badges',
  badgeLabel: 'season badges',
} as const satisfies Fields<FeedEvent['payload']>

/** A friend's profile page. `achievements` is a list of the achievements themselves, which the profile shows in full. */
export const PROFILE_FIELDS = {
  id: null,
  displayName: null,
  name: null,
  avatar: null,
  friendCode: null,
  equippedTitle: null,
  level: 'level',
  levelLabel: 'level',
  xp: 'level',
  currentLevelXp: 'level',
  nextLevelXp: 'level',
  lifetimeSessions: 'sessions',
  lifetimeVolumeKg: 'volume',
  bestStreak: 'streak',
  totalDistanceKm: 'distance',
  trophyCase: 'trophies',
  unlockedAchievementIds: 'achievements',
  achievements: 'achievements',
} as const satisfies Fields<PublicProfile>

/** `GET /api/friends/[id]/lifts`: a friend's best lifts. Checked against the real route's answer, not a type. */
export const FRIEND_LIFT_FIELDS = {
  // The shared exercise library's id, which names an exercise and not an account (#4831); null for a lift the friend added themselves.
  exerciseId: null,
  exerciseName: 'best lifts',
  estimated1rm: 'best lifts',
  achievedAt: 'best lifts',
} as const satisfies Record<string, Label>

/** `GET /api/friends/[id]/saved-meals`: one entry per meal, only for a friend who turned sharing on. */
export const SAVED_MEAL_ENTRY_FIELDS = { mealId: null, savedAt: null, meal: 'saved meals' } as const satisfies Record<string, Label>
export const SAVED_MEAL_FIELDS = { name: 'saved meals', servings: 'saved meals', ingredients: 'saved meals', rolled: 'saved meals' } as const satisfies Fields<SharedMeal>
export const SAVED_MEAL_INGREDIENT_FIELDS = {
  name: 'saved meals',
  weightG: 'saved meals',
  calories: 'saved meals',
  proteinG: 'saved meals',
  carbsG: 'saved meals',
  fatG: 'saved meals',
} as const satisfies Fields<SharedMealIngredient>

/** What a trainer sees of a trainee: only the programs they sent, as summaries (`GET /api/trainer/trainees/[traineeId]/programs`). */
export const TRAINER_SEES_FIELDS = {
  assignmentId: null,
  programId: null,
  name: 'the program’s name',
  isActive: 'whether it is switched on',
  sessionCount: 'how many sessions it has',
  assignedAt: 'when it was sent',
} as const satisfies Fields<AssignedProgramSummary>

/** What a trainee sees of their trainer on a program they sent (`GET /api/trainer/assigned-to-me`). */
export const TRAINEE_SEES_FIELDS = {
  assignmentId: null,
  programId: null,
  name: 'the program’s name',
  isActive: 'whether it is switched on',
  assignedAt: 'when it was sent',
  trainer: 'who sent it',
} as const satisfies Fields<ReceivedProgramAssignment>
export const TRAINER_COUNTERPARTY_FIELDS = { id: null, displayName: 'who sent it', name: 'who sent it', avatar: 'who sent it' } as const satisfies Fields<TrainerCounterparty>

/** The distinct labels of some field maps, in the order they first appear. */
export function labelsOf(...maps: readonly Record<string, Label>[]): string[] {
  const seen: string[] = []
  for (const map of maps) for (const label of Object.values(map)) if (label !== null && !seen.includes(label)) seen.push(label)
  return seen
}

/** The order a person would list the figures in. A label not named here still shows, after these. */
const FIGURE_ORDER = [
  'records',
  'sessions',
  'volume',
  'streak',
  'level',
  'achievements',
  'trophies',
  'distance',
  'best lifts',
  'season badges',
  'the day you last trained',
] as const

const inFigureOrder = (labels: readonly string[]) => {
  const rank = (label: string) => {
    const at = (FIGURE_ORDER as readonly string[]).indexOf(label)
    return at === -1 ? FIGURE_ORDER.length : at
  }
  return [...labels].sort((a, b) => rank(a) - rank(b))
}

/** The figures an accepted friend sees of you across every friend read. */
export const FRIEND_FIGURES: readonly string[] = inFigureOrder(
  labelsOf(FEED_PAYLOAD_FIELDS, LEADERBOARD_FIELDS, PROFILE_FIELDS, FRIEND_LIFT_FIELDS),
)

/** What a friend sees of your saved meals when you have turned sharing on. */
export const SAVED_MEAL_FIGURES: readonly string[] = labelsOf(SAVED_MEAL_FIELDS, SAVED_MEAL_INGREDIENT_FIELDS)

/** What your trainer sees of you, and what a person you train sees of you: programs only. */
export const TRAINER_SEES: readonly string[] = labelsOf(TRAINER_SEES_FIELDS)
