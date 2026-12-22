import { formatCount } from '@trainingai/shared/format/number';
import { parseDecimalInput } from '../../../shared/decimal-input';
import { rmrSchema, dexaSchema } from './clinical';
import { clinicalFields, type ClinicalField } from './clinical-fields';

// The words a clinical box shows about its own range, built from the schema the server checks
// against (so the sentence and the rule cannot drift apart) and never from the validator's text.
export type FieldRange = { min: number; max: number; whole: boolean };
type Kind = 'rmr' | 'dexa';
type NumberRules = { minValue: number | null; maxValue: number | null; isInt: boolean };

export function fieldRange(kind: Kind, key: string): FieldRange | null {
  let rule: unknown = (kind === 'rmr' ? rmrSchema : dexaSchema).shape[key as never];
  while (rule && typeof (rule as { unwrap?: unknown }).unwrap === 'function') {
    rule = (rule as { unwrap: () => unknown }).unwrap();
  }
  const n = rule as NumberRules | undefined;
  if (!n || n.minValue == null || n.maxValue == null) return null;
  return { min: n.minValue, max: n.maxValue, whole: n.isInt };
}

/** The longest a free-text box may be, read from the same schema; null when it has no limit there. */
export function textLimit(kind: Kind, key: string): number | null {
  let rule: unknown = (kind === 'rmr' ? rmrSchema : dexaSchema).shape[key as never];
  while (rule && typeof (rule as { unwrap?: unknown }).unwrap === 'function') {
    rule = (rule as { unwrap: () => unknown }).unwrap();
  }
  const limit = (rule as { maxLength?: number | null } | undefined)?.maxLength;
  return typeof limit === 'number' ? limit : null;
}

/** What a box shows when the save was refused for a reason no sentence above covers. */
export const CLINICAL_FIELD_FALLBACK = 'This value could not be saved. Check it and try again.';

const num = (n: number) => formatCount(n, { decimals: Number.isInteger(n) ? 0 : 2 });

/** "500 to 5,000 kcal/day", "0 to 100%", "-15 to 15". */
export function rangeText(range: FieldRange, unit?: string): string {
  const base = `${num(range.min)} to ${num(range.max)}`;
  if (!unit) return base;
  return unit === '%' ? `${base}%` : `${base} ${unit}`;
}

export function findField(kind: Kind, key: string): ClinicalField | undefined {
  return Object.values(clinicalFields[kind])
    .flat()
    .find((f) => f.key === key);
}

/** The sentence for a typed value that cannot be saved, or null when it can (or is empty). */
export function clinicalFieldProblem(kind: Kind, key: string, raw: string): string | null {
  const field = findField(kind, key);
  if (field?.text) {
    const limit = textLimit(kind, key);
    return limit !== null && raw.trim().length > limit
      ? `${field.label} can be up to ${formatCount(limit)} characters.`
      : null;
  }
  const range = fieldRange(kind, key);
  if (!field || !range || raw.trim() === '') return null;
  const value = parseDecimalInput(raw);
  const ok =
    value !== null &&
    value >= range.min &&
    value <= range.max &&
    (!range.whole || Number.isInteger(value));
  if (ok) return null;
  return `${field.label} must be ${range.whole ? 'a whole number' : 'a number'} from ${rangeText(range, field.unit)}.`;
}

/** Whether the required box (RMR kcal, body fat %) holds a finished number the server accepts. */
export function requiredFieldValid(kind: Kind, raw: string): boolean {
  if (!raw.trim()) return false;
  const schema = kind === 'rmr' ? rmrSchema.shape.rmrKcal : dexaSchema.shape.pctFat;
  return schema.safeParse(parseDecimalInput(raw) ?? NaN).success;
}

/** The muted line under a disabled Save: which box is needed and what it takes. */
export function requiredLine(kind: Kind): string {
  const field = Object.values(clinicalFields[kind])
    .flat()
    .find((f) => f.required);
  const range = field && fieldRange(kind, field.key);
  if (!field || !range) return '';
  return `Enter your ${field.required}, ${rangeText(range, field.unit)}.`;
}
