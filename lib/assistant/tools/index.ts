import type { AssistantTool } from '../tool'
import { profileTool } from './profile'
import { bodyHistoryTool } from './body-history'
import { injuriesTool } from './injuries'

export const ASSISTANT_TOOLS: AssistantTool[] = [profileTool, bodyHistoryTool, injuriesTool]
