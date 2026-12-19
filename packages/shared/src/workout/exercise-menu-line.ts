// One row of the exercise menu the program-builder prompts print: `name|muscle(role),...|equipment,...`.
// Muscle and equipment labels are stored text, so they go through the untrusted-text guard here, once,
// for every prompt that prints the menu (generate-program and builder-chat). #4903.
import { promptSafeLine, sanitiseUserText } from '../ai/untrusted-text'

export const EQUIPMENT_LABEL: Record<string, string> = {
  barbell: 'Barbell', dumbbell: 'Dumbbells', cable: 'Cables',
  kettlebell: 'Kettlebells', machine: 'Machines', bodyweight: 'Bodyweight',
}

export function exerciseMenuLine(ex: {
  name: string
  muscles: { muscle: string; role: string }[]
  equipment: string[]
}): string {
  const muscles = ex.muscles.map(m => `${sanitiseUserText(m.muscle)}(${m.role})`).join(',')
  const equipment = ex.equipment.map(e => sanitiseUserText(EQUIPMENT_LABEL[e.toLowerCase()] ?? e)).join(',')
  // The name keeps its printable characters (the model quotes it back) but loses what could start a new line.
  return `${promptSafeLine(ex.name)}|${muscles}|${equipment}`
}
