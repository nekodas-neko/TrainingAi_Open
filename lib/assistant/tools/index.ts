import type { AssistantTool } from '../tool'
import { profileTool } from './profile'
import { bodyHistoryTool } from './body-history'
import { injuriesTool } from './injuries'
import { trainingSummaryTool } from './training-summary'
import { workoutsTool } from './workouts'
import { liftHistoryTool } from './lift-history'
import { programsTool } from './programs'
import { cardioHistoryTool } from './cardio-history'
import { sleepAndRecoveryTool } from './sleep-and-recovery'
import { nutritionTotalsTool } from './nutrition-totals'

export const ASSISTANT_TOOLS: AssistantTool[] = [
  profileTool, bodyHistoryTool, injuriesTool,
  trainingSummaryTool, workoutsTool, liftHistoryTool, programsTool,
  cardioHistoryTool, sleepAndRecoveryTool, nutritionTotalsTool,
]
