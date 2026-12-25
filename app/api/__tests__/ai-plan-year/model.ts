/**
 * The stand-in for the AI model: a seeded function that reads the prompt the real code built and
 * answers in the real schema, sometimes badly. It makes no network call.
 */
import { NoObjectGeneratedError } from 'ai'
import { PrescriptionSchema } from '@trainingai/shared/ai-periodization/prescription-schema'
import { rng } from '../two-phone/rng'

export type ModelMood = 'normal' | 'deload-happy' | 'move-happy' | 'broken' | 'calm'

const PHASES = ['accumulation', 'intensification', 'realisation', 'deload'] as const
type Phase = (typeof PHASES)[number]

export interface ModelStats {
  calls: number
  kinds: Record<string, number>
}

export function makeModel(seed: number) {
  const r = rng(seed ^ 0x5ca1ab1e)
  const stats: ModelStats = { calls: 0, kinds: {} }
  let mood: ModelMood = 'normal'

  const refuse = (why: string) => new NoObjectGeneratedError({
    message: why, text: '', finishReason: 'content-filter',
    response: { id: 'stand-in', modelId: 'stand-in', timestamp: new Date() },
    usage: {} as never,
  })

  function answer(prompt: string) {
    stats.calls++
    const current = /^Phase: (\w+)/m.exec(prompt)?.[1] as Phase | undefined
    const lifts = [...prompt.matchAll(/^ {2}- (.+?) \(id: ([0-9a-f-]{36}), role: (\w+)/gm)]
      .map(m => ({ name: m[1], id: m[2], role: m[3] }))
    if (!current || !lifts.length) throw new Error('the stand-in could not read the prompt')

    const roll = r.next()
    // `calm` always says stay: the scripted sequences use it.
    const [stay, move, deload, swap, refusal, broken] = mood === 'calm' ? [1, 0, 0, 0, 0, 0]
      : mood === 'deload-happy' ? [0.2, 0.05, 0.6, 0.05, 0.05, 0.05]
      : mood === 'move-happy' ? [0.15, 0.7, 0.05, 0.02, 0.04, 0.04]
      : mood === 'broken' ? [0.1, 0.1, 0.05, 0.05, 0.25, 0.45]
      : [0.55, 0.18, 0.07, 0.05, 0.05, 0.07]
    const kind = roll < stay ? 'stay' : roll < stay + move ? 'move' : roll < stay + move + deload ? 'deload'
      : roll < stay + move + deload + swap ? 'swap' : roll < stay + move + deload + swap + refusal ? 'refusal'
      : roll < stay + move + deload + swap + refusal + broken ? 'broken' : 'none'
    stats.kinds[kind] = (stats.kinds[kind] ?? 0) + 1
    if (kind === 'refusal') throw refuse('the stand-in refused')
    if (kind === 'none') throw new Error('the stand-in gave no answer')

    const next: Record<Phase, Phase> = { accumulation: 'intensification', intensification: 'realisation', realisation: 'deload', deload: 'accumulation' }
    const shape: Record<Phase, { sets: number; reps: number; pct: number; rest: number }> = {
      accumulation: { sets: 3, reps: 8, pct: 70, rest: 120 },
      intensification: { sets: 4, reps: 5, pct: 80, rest: 180 },
      realisation: { sets: 3, reps: 3, pct: 88, rest: 240 },
      deload: { sets: 2, reps: 6, pct: 52, rest: 120 },
    }
    const phase = kind === 'move' ? next[current] : current
    const base = shape[phase]
    let exercises = lifts.map(l => ({
      session_exercise_id: l.id, name: l.name,
      sets: base.sets + r.int(0, 1), reps: base.reps + r.int(-1, 1), pct: base.pct + r.int(-3, 3), rest_sec: base.rest,
    }))
    let answered: Phase = phase
    let action: string = kind === 'move' ? 'transition_recommended' : kind === 'deload' ? 'deload_recommended'
      : kind === 'swap' ? 'session_swap_recommended' : 'stay'

    if (kind === 'broken') {
      const how = r.pick(['skip', 'huge', 'tiny', 'fraction', 'unknown-id', 'twice', 'missing', 'extremes', 'schema'])
      stats.kinds[`broken:${how}`] = (stats.kinds[`broken:${how}`] ?? 0) + 1
      if (how === 'skip') { answered = r.pick(PHASES); action = 'transition_recommended' }
      else if (how === 'huge') exercises = exercises.map(e => ({ ...e, pct: 100 }))
      else if (how === 'tiny') exercises = exercises.map(e => ({ ...e, pct: 0 }))
      else if (how === 'fraction') exercises = exercises.map(e => ({ ...e, pct: e.pct / 100 }))
      else if (how === 'unknown-id') exercises = [{ ...exercises[0], session_exercise_id: '00000000-0000-4000-8000-000000000000' }, ...exercises.slice(1)]
      else if (how === 'twice') exercises = [...exercises, { ...exercises[0], pct: 95 }]
      else if (how === 'missing') exercises = exercises.slice(0, 1)
      else if (how === 'extremes') exercises = exercises.map(e => ({ ...e, sets: 10, reps: 30, rest_sec: 600 }))
      else exercises = []
    }

    const object = { phase: answered, phase_action: action, exercises, deload: action === 'deload_recommended', reasoning: 'Stand-in answer.' }
    const parsed = PrescriptionSchema.safeParse(object)
    if (!parsed.success) throw refuse('the stand-in broke the schema')
    return { object: parsed.data, usage: { inputTokens: 1, outputTokens: 1 }, response: { modelId: 'stand-in' } }
  }

  return { answer, stats, setMood: (m: ModelMood) => { mood = m } }
}
