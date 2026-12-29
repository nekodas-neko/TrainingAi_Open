import { z, type ZodType } from 'zod';

// #5324: a schema's own error message is its whole issue list as JSON. A form that checks what the
// person typed words the first issue instead, and never shows a field path or a rule's name.

/** A value a save refused; its message is the one sentence to show. */
export class RefusedValue extends Error {}

export type FieldWords = {
  /** The field as it reads mid-sentence: "the program name", "the reps". */
  label: string;
  /** Said when the field is empty. */
  missing?: string;
  /** Said whatever is wrong with it, where the bounds would not read in the screen's own unit. */
  sentence?: string;
};
/** Keyed by the issue's path, list positions written `*`; `''` is a rule over the whole form. */
export type FormWords = Record<string, FieldWords>;

export const REFUSED_FALLBACK = 'Something here cannot be saved. Check the values and try again.';

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function sentence(issue: z.core.$ZodIssue, form: FormWords): string {
  const words = form[issue.path.map((key) => (typeof key === 'number' ? '*' : String(key))).join('.')];
  if (!words) return REFUSED_FALLBACK;
  if (words.sentence) return words.sentence;
  const { label, missing = `Enter ${label}.` } = words;
  const subject = capitalised(label);
  if (issue.code === 'too_small') {
    if (issue.origin === 'string') return missing;
    if (issue.origin === 'number') {
      return `${subject} must be ${issue.inclusive ? 'at least' : 'more than'} ${issue.minimum}.`;
    }
  }
  if (issue.code === 'too_big') {
    if (issue.origin === 'string') return `${subject} can be at most ${issue.maximum} characters.`;
    if (issue.origin === 'number') return `${subject} can be at most ${issue.maximum}.`;
  }
  if (issue.code === 'invalid_type') {
    if (issue.expected === 'int') return `${subject} must be a whole number.`;
    return issue.expected === 'number' ? `Enter ${label} as a number.` : missing;
  }
  // A custom rule on a text field is the "nothing but blanks" one.
  if (issue.code === 'custom' && words.missing) return words.missing;
  return `Check ${label} and try again.`;
}

/** The sentence for a schema refusal; null for any other failure. */
export function refusalSentence(error: unknown, form: FormWords): string | null {
  return error instanceof z.ZodError ? sentence(error.issues[0]!, form) : null;
}

/** `schema.parse`, refusing with a sentence. */
export function checked<T>(schema: ZodType<T>, value: unknown, form: FormWords): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new RefusedValue(sentence(result.error.issues[0]!, form));
}
