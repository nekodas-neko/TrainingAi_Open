// The muscle and equipment labels on an exercise row. Both reach the program-builder prompt as
// part of the exercise menu, so what is stored is held to a short label: bounded, cleaned the way
// an exercise name is, and limited to the characters a label uses. A sentence cannot fit in 40
// characters of letters, digits and a few joiners without looking like what it is, and the
// characters an instruction needs to own a line (newline, angle brackets, `;`, `:`, `|`, `,`) are
// refused. Longest seeded value: 10 characters (equipment) and 11 (muscle); every seeded value
// matches the character set.
import { z } from 'zod'
import { promptSafeLine } from '../ai/untrusted-text'
import { hasVisibleCharacter } from './visible-name'

export const MAX_EXERCISE_TAG_LENGTH = 40
export const MAX_EXERCISE_TAGS = 20
export const EXERCISE_TAG_MESSAGE = 'Muscle and equipment names are short labels: letters, numbers, spaces and - / ( ) & + . \' only.'

const LABEL_CHARS = /^[\p{L}\p{N} '’/()&+.-]+$/u

export const exerciseTag = z.string().max(MAX_EXERCISE_TAG_LENGTH, EXERCISE_TAG_MESSAGE)
  .transform(promptSafeLine)
  .refine(v => hasVisibleCharacter(v) && LABEL_CHARS.test(v), { message: EXERCISE_TAG_MESSAGE })

export const exerciseEquipmentList = z.array(exerciseTag).max(MAX_EXERCISE_TAGS)

export const exerciseMuscleList = z.array(
  z.object({ muscle: exerciseTag, role: z.enum(['main', 'secondary']) }).strict(),
).max(MAX_EXERCISE_TAGS)
