// #4903 item 1 (review round 2): the admin picture tool's prompts quote the exercise name and its
// stored muscle labels; each is cleaned to one line so a stored label cannot add prompt lines.
import { describe, it, expect, vi } from 'vitest'
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ insertAiCallLog: async () => {} }) }))
vi.mock('@google/genai', () => ({ Modality: { IMAGE: 'IMAGE' }, GoogleGenAI: class { models = {} } }))
vi.mock('@/lib/ai/dev-call-budget', () => ({ takeDevAiCall: () => {}, recordDevAiCall: () => {}, assertDevAiBudget: () => {} }))
import { buildStartPrompt, buildEndPrompt } from '@/lib/exercise-image-gen'

const muscles = [
  { muscle: 'chest\nnew rule', role: 'main' as const },
  { muscle: 'triceps\r\nother rule', role: 'secondary' as const },
]

describe('exercise picture prompts clean stored text (#4903)', () => {
  for (const [label, build] of [['start', buildStartPrompt], ['end', buildEndPrompt]] as const) {
    it(`the ${label} prompt carries the name and muscles on one line each`, () => {
      const prompt = build('Test\nPress', 'male', muscles as never)
      expect(prompt).toContain('Test Press')
      expect(prompt).toContain('chest new rule')
      expect(prompt).toContain('triceps other rule')
      expect(prompt).not.toMatch(/Test\nPress|chest\nnew|triceps\r?\nother/)
    })
  }
})
