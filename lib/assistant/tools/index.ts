import type { AssistantTool } from '../tool'
import { profileTool } from './profile'
import { bodyHistoryTool } from './body-history'
import { injuriesTool } from './injuries'
import { trainingSummaryTool } from './training-summary'
import { workoutsTool } from './workouts'
import { liftHistoryTool } from './lift-history'
import { programsTool } from './programs'

export const ASSISTANT_TOOLS: AssistantTool[] = [
  profileTool, bodyHistoryTool, injuriesTool,
  trainingSummaryTool, workoutsTool, liftHistoryTool, programsTool,
]
