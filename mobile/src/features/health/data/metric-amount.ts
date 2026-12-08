import { parseDecimalInput } from '../../../shared/decimal-input';

// The number typed into the Log sheet (steps, weight, body fat, water). Text that is not a
// finished number, including an ambiguous "12,000", is refused with the sheet's own message.
export function metricAmount(raw: string): number {
  const amount = parseDecimalInput(raw);
  if (amount === null) throw new Error('Enter a valid number.');
  return amount;
}
