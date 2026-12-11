export const ACTIVITY_LEVELS = ['sedentary', 'light', 'moderate', 'active', 'extra_active'] as const
export type ActivityLevel = typeof ACTIVITY_LEVELS[number]

export const FITNESS_GOALS = ['lose_weight', 'maintain', 'build_muscle', 'recomp'] as const
export type FitnessGoal = typeof FITNESS_GOALS[number]

export interface User {
  id: string
  oauthSub?: string   // null for email/password accounts
  email: string
  name?: string
  isActive: boolean
  isAdmin: boolean
  createdAt: Date
  displayName?: string
  heightCm?: number
  dateOfBirth?: string   // 'YYYY-MM-DD'
  weightGoalKg?: number | null
  avatar?: string        // base64 data URL
  timezone: string       // IANA timezone, e.g. 'Australia/Brisbane'
  sex?: string | null    // 'male' | 'female' | 'other' | null
  friendCode?: string | null
  equippedTitle?: string | null
  activityLevel?: ActivityLevel | null
  fitnessGoal?: FitnessGoal | null
  lastGoalReviewAt?: Date | null
  /** #3369: a sign-in older than this is refused. Set by an admin's data reset; absent for everyone else. */
  sessionsValidFrom?: Date | null
  /** #3829: a sign-in older than this is refused, and nothing else (not the data epoch). Set when a
   *  Google link clears the password; absent for everyone else. */
  signInsValidFrom?: Date | null
}
