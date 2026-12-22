
/**
 * What crosses from one account to another (#4840): the one description of the fields each friend read and each trainer
 * read returns, with a plain word for what each field tells the other person. The "Who sees what" page reads its lists
 * from here instead of keeping its own copy of what a route sends, so the page cannot say less than the route does.
 *
 * A field maps to a plain label ("sessions", "best lifts"), or to `null` when it only says who someone is (an id, a name,
 * an avatar) and is not a figure. Each map is checked against the type its route returns in
 * `what-others-see-fields.ts`, so a field added to that type does not compile until it is listed here and given a label.
 * The check lives apart because the friends types import the web icon set, which the phone app cannot load. The two reads whose shape is built in the route itself
 * (a friend's lifts, a friend's saved meals) are checked at runtime by `app/api/friends/__tests__/what-others-see-4840.test.ts`,
 * which calls the real routes and fails if their answer gains a field this file does not list.
 */
export type Label = string | readonly string[] | null

/**
 * The profile sends every achievement with its `current`, `goal` and `progress` (`lib/achievements.ts`), and those carry
 * more than "what you unlocked": the figures behind each kind, said here one by one so the page does not hide them behind
 * the word "achievements".
 */
export const ACHIEVEMENT_PROGRESS_FIGURES = [
  'how many sets you have logged',
  'how many personal records you have set',
  'how many workouts you did before 7am or after 9pm',
  'how many calendar months you have trained',
  'food-logging and calorie-goal streaks',
  'how many days you have logged food',
  'sleep-tracking streaks and days logged',
  'how many times you weighed in',
  'your best daily steps',
  'your squat, bench and deadlift one-rep maxes',
] as const

/**
 * Which figures each `AchievementFigures` field (`lib/achievements.ts`) carries into an achievement's `current`: one of
 * the whole-account labels the profile already sends (sessions, volume, streak) or one of `ACHIEVEMENT_PROGRESS_FIGURES`.
 * Keyed on the field a definition reads, not on its category, so a new achievement in an old category that reads a new
 * figure fails `lib/__tests__/achievement-figures-shared.test.ts` until the page names that figure (#4848).
 */
export const ACHIEVEMENT_FIGURE_FIELDS: Record<string, readonly string[]> = {
  totalSessions: ['sessions'],
  totalVolumeKg: ['volume'],
  totalSets: ['how many sets you have logged'],
  bestStreak: ['streak'],
  prCount: ['how many personal records you have set'],
  earlyBirdCount: ['how many workouts you did before 7am or after 9pm'],
  nightOwlCount: ['how many workouts you did before 7am or after 9pm'],
  monthsActive: ['how many calendar months you have trained'],
  foodDays: ['how many days you have logged food'],
  foodBestStreak: ['food-logging and calorie-goal streaks'],
  calorieGoalBestStreak: ['food-logging and calorie-goal streaks'],
  sleepDays: ['sleep-tracking streaks and days logged'],
  sleepBestStreak: ['sleep-tracking streaks and days logged'],
  weightLogCount: ['how many times you weighed in'],
  maxDailySteps: ['your best daily steps'],
  prFor: ['your squat, bench and deadlift one-rep maxes'],
}

/** A friend's whole-account figures: the leaderboard entry every accepted friend is shown for you. */
export const LEADERBOARD_FIELDS = {
  userId: null,
  displayName: null,
  avatar: null,
  // A title can name a nutrition or sleep milestone, so it is a figure and not only a name.
  equippedTitle: 'the title you chose to show',
  isSelf: null,
  weeklySessions: 'sessions',
  weeklyVolumeKg: 'volume',
  weeklyStreak: 'streak',
  allTimeSessions: 'sessions',
  allTimeVolumeKg: 'volume',
  allTimeStreak: 'streak',
  currentStreak: 'streak',
  lastTrainedDate: 'the day you last trained',
} as const satisfies Record<string, Label>

/** An item in a friend's feed. `loadFriendFeed` sends only records (`pr`) and finished workouts (`session`) today. */
export const FEED_EVENT_FIELDS = {
  type: null,
  userId: null,
  displayName: null,
  avatar: null,
  // A title can name a nutrition or sleep milestone, so it is a figure and not only a name.
  equippedTitle: 'the title you chose to show',
  payload: 'records',
  occurredAt: 'the time of each finished workout',
  eventKind: null,
  eventId: null,
} as const satisfies Record<string, Label>

/**
 * The event kinds `loadFriendFeed` emits today and the payload keys each one fills. `level_up` and `season_badge` are in
 * the feed type but nothing emits them, so their payload fields below say null. `lib/data/postgres/__tests__/friend-feed-kinds-4848.test.ts`
 * calls the real loader and fails when it emits another kind or fills another key, so adding an emitter means updating
 * this list and the labels below together (#4848).
 */
export const FEED_KINDS_SENT = {
  pr: ['exerciseName', 'weightKg'],
  session: ['achievementName'],
} as const satisfies Record<string, readonly (keyof typeof FEED_PAYLOAD_FIELDS)[]>

export const FEED_PAYLOAD_FIELDS = {
  exerciseName: 'records',
  weightKg: 'records',
  // Kinds no route sends today (`level_up`, `season_badge`): in the type, never in an answer, so not shown as a figure.
  achievementId: null,
  achievementName: null,
  xpReward: null,
  level: null,
  seasonLabel: null,
  badgeLabel: null,
} as const satisfies Record<string, Label>

/** A friend's profile page. `achievements` is the whole list of achievements, each with the progress figure behind it. */
export const PROFILE_FIELDS = {
  id: null,
  displayName: null,
  name: null,
  avatar: null,
  friendCode: 'your friend code',
  // A title can name a nutrition or sleep milestone, so it is a figure and not only a name.
  equippedTitle: 'the title you chose to show',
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
  achievements: ACHIEVEMENT_PROGRESS_FIGURES,
  // Present only when part of the achievement read failed; it names which part, and says nothing about you.
  degraded: null,
} as const satisfies Record<string, Label>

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
export const SAVED_MEAL_FIELDS = { name: 'saved meals', servings: 'saved meals', ingredients: 'saved meals', rolled: 'saved meals' } as const satisfies Record<string, Label>
export const SAVED_MEAL_INGREDIENT_FIELDS = {
  name: 'saved meals',
  weightG: 'saved meals',
  calories: 'saved meals',
  proteinG: 'saved meals',
  carbsG: 'saved meals',
  fatG: 'saved meals',
} as const satisfies Record<string, Label>

/** What a trainer sees of a trainee: only the programs they sent, as summaries (`GET /api/trainer/trainees/[traineeId]/programs`). */
export const TRAINER_SEES_FIELDS = {
  assignmentId: null,
  programId: null,
  name: 'the program’s name',
  isActive: 'whether it is switched on',
  sessionCount: 'how many sessions it has',
  assignedAt: 'when it was sent',
} as const satisfies Record<string, Label>

/** What a trainee sees of their trainer on a program they sent (`GET /api/trainer/assigned-to-me`). */
export const TRAINEE_SEES_FIELDS = {
  assignmentId: null,
  programId: null,
  name: 'the program’s name',
  isActive: 'whether it is switched on',
  assignedAt: 'when it was sent',
  trainer: 'who sent it',
} as const satisfies Record<string, Label>
export const TRAINER_COUNTERPARTY_FIELDS = { id: null, displayName: 'who sent it', name: 'who sent it', avatar: 'who sent it' } as const satisfies Record<string, Label>

/** The distinct labels of some field maps, in the order they first appear. */
export function labelsOf(...maps: readonly Record<string, Label>[]): string[] {
  const seen: string[] = []
  for (const map of maps) {
    for (const entry of Object.values(map)) {
      if (entry === null) continue
      for (const label of typeof entry === 'string' ? [entry] : entry) if (!seen.includes(label)) seen.push(label)
    }
  }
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
  ...ACHIEVEMENT_PROGRESS_FIGURES,
  'the title you chose to show',
  'trophies',
  'distance',
  'best lifts',
  'the day you last trained',
  'the time of each finished workout',
  'your friend code',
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
  labelsOf(FEED_EVENT_FIELDS, FEED_PAYLOAD_FIELDS, LEADERBOARD_FIELDS, PROFILE_FIELDS, FRIEND_LIFT_FIELDS),
)

/** What a friend sees of your saved meals when you have turned sharing on. */
export const SAVED_MEAL_FIGURES: readonly string[] = labelsOf(SAVED_MEAL_FIELDS, SAVED_MEAL_INGREDIENT_FIELDS)

/** What your trainer sees of you, and what a person you train sees of you: programs only. */
export const TRAINER_SEES: readonly string[] = labelsOf(TRAINER_SEES_FIELDS)
