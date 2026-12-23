import { z } from 'zod'
import { normalizeExerciseName } from '../exercise-gif-matcher'
import { equipmentFromNamePrefix } from './equipment'
import { promptSafeLine } from '../ai/untrusted-text'
import type { GeneratedExercise, GeneratedSession } from '../types/builder'
import { capPrimariesPerSession } from './exercise-role'
import {
  resolveAgainstLibrary,
  normaliseExerciseWords,
  type ExerciseNameResolver,
  type MuscleAssignedExercise,
} from './exercise-name-resolver'
import { GOAL_STYLE_RULES } from './known-styles'

/**
 * What the MODEL is asked to return for one exercise, by `/api/generate-program` and
 * `/api/builder-chat` alike (#3750). No muscles: `cleanModelProgram` writes the library's over
 * whatever the model would say, and they are a field it is known to get wrong (RV-76).
 *
 * Not to be confused with the request-side `GeneratedExerciseSchema` in
 * `validation/generated-program.ts`, which is `.strict()`, validates the program the builder client
 * posts back, and does carry muscles.
 */
export const ModelExerciseSchema = z.object({
  name: z.string(),
  exerciseRole: z.enum(['primary', 'secondary', 'accessory']),
  progressionStyleName: z.string(),
})

export const ModelSessionSchema = z.object({
  name: z.string(),
  icon: z.string(),
  exercises: z.array(ModelExerciseSchema),
})

export type ModelSession = z.infer<typeof ModelSessionSchema>

/** Used when the model's icon is not an emoji: by the session's name, then its first word. */
const SESSION_EMOJI: Record<string, string> = {
  push: '🫸', pull: '🫷', legs: '🦵', upper: '💪', lower: '🦵',
  'full body': '🏋️', cardio: '🏃', core: '🔥', arms: '💪',
  back: '🔙', chest: '🫁', shoulders: '🙆', glutes: '🍑',
}
const DEFAULT_SESSION_EMOJI = '🏋️'

function knownIcon(sessionName: string, icon: string): string {
  if (/\p{Emoji_Presentation}|\p{Extended_Pictographic}/u.test(icon ?? '')) return icon
  const key = sessionName.toLowerCase()
  return SESSION_EMOJI[key] ?? SESSION_EMOJI[key.split(' ')[0]] ?? DEFAULT_SESSION_EMOJI
}

export interface CleanModelProgramOptions<L extends MuscleAssignedExercise> {
  /** The library the model was allowed to pick from. Each route builds its own. */
  resolver: ExerciseNameResolver<L>
  /** The training goal. Without one (the chat may not be told it) the model's styles are kept. */
  goal?: string | null
  /** The user's progression styles, name to id. */
  styleIdByName: ReadonlyMap<string, string>
  /** Replace an icon that is not an emoji with a known one. */
  fallbackIcon?: boolean
}

/**
 * Turn the sessions a model returned into ones the app can store. The one implementation behind
 * both program routes: they used to do this separately, and the chat kept an exercise only on an
 * exact name match, so it removed a paraphrase the generator would have kept (#3750).
 *
 * In order, per session:
 *  1. each name is resolved against the library (`resolveAgainstLibrary`: exact, normalised, word
 *     order) and takes the library's spelling and muscles; a name it does not hold is dropped and
 *     returned in `dropped`;
 *  2. primaries are capped (`capPrimariesPerSession`), after the drop so a removed name cannot
 *     spend the session's one primary, and before the style, which is chosen from the role;
 *  3. with a goal, the style comes from `GOAL_STYLE_RULES` by role: always for a primary or a
 *     secondary, and for an accessory only when the model's choice is not one of the user's styles.
 *
 * It does not decide what a drop or an emptied session is worth; each route does.
 */
export function cleanModelProgram<L extends MuscleAssignedExercise>(
  sessions: readonly ModelSession[],
  { resolver, goal, styleIdByName, fallbackIcon = false }: CleanModelProgramOptions<L>,
): { sessions: GeneratedSession[]; dropped: string[] } {
  const goalRules = goal ? GOAL_STYLE_RULES[goal] : undefined
  const dropped: string[] = []

  const cleaned = sessions.map((sess): GeneratedSession => {
    const { resolved, unresolved } = resolveAgainstLibrary(sess.exercises, resolver)
    dropped.push(...unresolved)

    const exercises = capPrimariesPerSession(resolved).map((ex): GeneratedExercise => {
      const role = ex.exerciseRole
      let styleName = ex.progressionStyleName
      if (goalRules) {
        const enforced = goalRules[role] ?? goalRules.accessory
        if (role === 'primary' || role === 'secondary' || !styleIdByName.has(styleName)) {
          styleName = enforced
        }
      }
      return {
        name: ex.name,
        exerciseRole: role,
        progressionStyleName: styleName || undefined,
        progressionStyleId: styleIdByName.get(styleName),
        mainMuscles: ex.mainMuscles,
        secondaryMuscles: ex.secondaryMuscles,
      }
    })

    return {
      name: sess.name,
      icon: fallbackIcon ? knownIcon(sess.name, sess.icon) : sess.icon,
      exercises,
    }
  })

  return { sessions: cleaned, dropped }
}

/** A name or an answer as words two spellings share: the resolver's folding, and for prose also
 *  "crunches", "flies", "RDLs" and "pull-ups" against "pullups". */
function spoken(text: string): string {
  const prose = text.toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/(ch|sh|ss)es\b/g, '$1')
    .replace(/ies\b/g, 'y')
    .replace(/\b(rdl|ohp)s\b/g, '$1')
  return normaliseExerciseWords(prose).replace(/\b(pull|push|chin|sit|step) (up|down)\b/g, '$1$2')
}

/** Words that say which variant of a movement without changing what a person calls it. */
const LOOSE_QUALIFIERS = /\b(?:seated|standing|lying|flat|weighted|assisted|conventional|bent ?over|chest supported|back(?= squat))\b/g
/** A word that, put before a name, makes it another lift: "incline bench press" is not "Bench Press". */
const OTHER_LIFT_WORDS = new Set(spoken(
  'incline decline front overhead reverse romanian sumo split goblet hack pendlay upright hammer preacher lateral ' +
  'bulgarian stiff deficit paused box leg hip calf chest shoulder face nordic wrist grip arm',
).split(' '))

const tidyWords = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The shorter things a person calls an exercise: without its equipment, then without its loose qualifiers. */
function shortForms(full: string): string[] {
  const bare = tidyWords(full.replace(/\b(?:ez|trap)(?: bar)+\b/g, ' ').split(' ').filter(w => !equipmentFromNamePrefix(w)).join(' '))
  return [bare, tidyWords(bare.replace(LOOSE_QUALIFIERS, ' '))].filter(form => form && form !== full)
}

const holds = (text: string, phrase: string) => ` ${text} `.includes(` ${phrase} `)

/** Whether `said` holds `phrase` as whole words that do not belong to a longer lift's name, or, for a lift
 *  whose name says its `equipment`, to the same lift on another ("cable row" for Barbell Row). */
function mentions(said: string, phrase: string, equipment: string | null = null): boolean {
  const text = ` ${said} `
  for (let at = text.indexOf(` ${phrase} `); at >= 0; at = text.indexOf(` ${phrase} `, at + 1)) {
    const before = text.slice(0, at).split(' ').pop()!
    const other = equipment && equipmentFromNamePrefix(before)
    if (!OTHER_LIFT_WORDS.has(before) && !(other && other !== equipment)) return true
  }
  return false
}

/**
 * #5064. The exercises an edited program gained or lost that the model's own answer does not name, so the
 * caller can say so in plain words. It changes nothing: an addition the person asked for stays.
 *
 * Both programs are compared as a whole (a move between days is neither), each name cleaned and then read as
 * the library's. `dropped` are names `cleanModelProgram` removed; the caller already reports those.
 *
 * A name counts as said in its short form too ("the squat" for "Barbell Back Squat"), unless another exercise
 * of either program could be meant by it.
 */
export function unmentionedExerciseChanges<L extends MuscleAssignedExercise>(
  before: readonly { exercises: readonly { name: string }[] }[],
  after: readonly { exercises: readonly { name: string }[] }[],
  { resolver, answer, dropped }: { resolver: ExerciseNameResolver<L>; answer: string; dropped: readonly string[] },
): { added: string[]; removed: string[] } {
  const key = (name: string) => resolver.resolve(name)?.name ?? normalizeExerciseName(name)
  const namesIn = (sessions: typeof before) => sessions.flatMap(s => s.exercises.map(e => promptSafeLine(e.name)))
  /** The names of `names` that `others` does not account for, one for one. */
  const extra = (names: string[], others: string[]) => {
    const left = new Map<string, number>()
    for (const o of others) left.set(key(o), (left.get(key(o)) ?? 0) + 1)
    return names.filter(n => {
      const have = left.get(key(n)) ?? 0
      left.set(key(n), have - 1)
      return have <= 0
    })
  }
  const [was, is] = [namesIn(before), namesIn(after)]
  const said = spoken(answer)
  const every = [...new Set([...was, ...is])].map(n => ({ id: key(n), words: spoken(key(n)) }))
  const names = (name: string) => {
    const id = key(name)
    const full = [...new Set([spoken(name), spoken(id)])]
    const short = full.flatMap(shortForms).filter(form => !every.some(e => e.id !== id && holds(e.words, form)))
    const equipment = equipmentFromNamePrefix(id)
    return full.some(form => mentions(said, form)) || short.some(form => mentions(said, form, equipment))
  }
  const unsaid = (list: string[]) => [...new Set(list)].filter(n => !names(n))
  return { added: unsaid(extra(is, was)), removed: unsaid(extra(extra(was, is), dropped.map(promptSafeLine))) }
}
