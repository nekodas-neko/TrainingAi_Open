import type { SharedMeal, SharedMealIngredient } from '../nutrition/label-payload'
import type { FeedEvent, LeaderboardEntry, PublicProfile } from '../types/friends'
import type { AssignedProgramSummary, ReceivedProgramAssignment, TrainerCounterparty } from '../types/trainer'
import type {
  FEED_EVENT_FIELDS,
  FEED_PAYLOAD_FIELDS,
  LEADERBOARD_FIELDS,
  PROFILE_FIELDS,
  SAVED_MEAL_FIELDS,
  SAVED_MEAL_INGREDIENT_FIELDS,
  TRAINEE_SEES_FIELDS,
  TRAINER_COUNTERPARTY_FIELDS,
  TRAINER_SEES_FIELDS,
} from './what-others-see'

/**
 * Compile-time check that each map in `what-others-see.ts` lists exactly the fields of the type its route returns (#4840):
 * a field added to or removed from the type fails the root typecheck until the map is updated. It lives apart from the
 * maps because `types/friends` imports the web icon set, which the phone app (which reads the maps) cannot load. Nothing
 * imports this file; the root typecheck covers it.
 */
type Exactly<T, F> = [Exclude<keyof T, keyof F>, Exclude<keyof F, keyof T>] extends [never, never] ? true : never

// Each line fails to compile (true is not assignable to never) when a map and its type differ.
const check0: Exactly<LeaderboardEntry, typeof LEADERBOARD_FIELDS> = true
const check1: Exactly<FeedEvent, typeof FEED_EVENT_FIELDS> = true
const check2: Exactly<FeedEvent['payload'], typeof FEED_PAYLOAD_FIELDS> = true
const check3: Exactly<PublicProfile, typeof PROFILE_FIELDS> = true
const check4: Exactly<SharedMeal, typeof SAVED_MEAL_FIELDS> = true
const check5: Exactly<SharedMealIngredient, typeof SAVED_MEAL_INGREDIENT_FIELDS> = true
const check6: Exactly<AssignedProgramSummary, typeof TRAINER_SEES_FIELDS> = true
const check7: Exactly<ReceivedProgramAssignment, typeof TRAINEE_SEES_FIELDS> = true
const check8: Exactly<TrainerCounterparty, typeof TRAINER_COUNTERPARTY_FIELDS> = true
export const whatOthersSeeFieldsMatch = [check0, check1, check2, check3, check4, check5, check6, check7, check8]
