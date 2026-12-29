import { formatCount } from '@trainingai/shared/format/number';
import { parseDecimalInput } from './decimal-input';

export type AmountLimits = {
  min: number;
  max: number;
  /** What follows the number in the sentence: "g", "servings". */
  unit: string;
  /** Overrides `n < min`, where the store rounds before it compares. */
  tooSmall?: (n: number) => boolean;
};

// #5343. Why a typed amount cannot be used, as one sentence, or null when it can. A trailing point or
// comma is a decimal on the way, so "1." reads as 1.
export function amountProblem(raw: string, { min, max, unit, tooSmall = (n) => n < min - 1e-9 }: AmountLimits): string | null {
  const text = raw.trim();
  if (!text) return unit === 'g' ? 'Enter an amount in grams.' : `Enter an amount of ${unit}.`;
  const n = parseDecimalInput(finishedAmount(text));
  if (n === null) return 'Enter a number, such as 14 or 1.5.';
  // Up, so the amount the sentence names is one that is accepted.
  if (tooSmall(n)) return `The smallest amount is ${formatCount(Math.ceil(min * 100 - 1e-9) / 100, { decimals: 2 })} ${unit}.`;
  if (n > max + 1e-9) return `The largest amount is ${formatCount(max, { decimals: 2 })} ${unit}.`;
  return null;
}

export const finishedAmount = (raw: string) => raw.trim().replace(/(\d)[.,]$/, '$1');
