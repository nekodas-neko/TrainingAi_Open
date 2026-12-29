import { useState } from 'react';
import { roundTo } from '@trainingai/shared/stats';
import { amountProblem, finishedAmount, type AmountLimits } from '../amount-problem';
import { useReportProblem } from '../amount-blocked';
import { parseDecimalInput, typedTextStands, type TypedText } from '../decimal-input';
import { NumericStepper } from './NumericStepper';

// A stepper over a number the caller stores. The box keeps what was typed ("1.", "1,5", ""),
// never "NaN"; `onValue` gets the number once the text is finished and null while it is not.
// With `limits` it is an amount box (#5343): text that cannot be used stays, with the reason under
// it, `onValue` gets null and `onProblem` is told, so the sheet can hold its button.
export function DecimalStepper({
  value,
  onValue,
  limits,
  onProblem,
  ...rest
}: {
  value: number;
  onValue: (value: number | null) => void;
  limits?: AmountLimits;
  onProblem?: (blocked: boolean) => void;
} & Omit<React.ComponentProps<typeof NumericStepper>, 'value' | 'onChange' | 'error'>) {
  const [typed, setTyped] = useState<(TypedText & { problem: string | null }) | null>(null);
  const stands = typedTextStands(typed, value);
  const problem = stands ? typed!.problem : null;
  useReportProblem(!!problem, onProblem);
  // A converted weight can carry a float tail; the box does not show it (#5344).
  const text = stands ? typed!.text : Number.isFinite(value) ? String(roundTo(value, 4)) : '';
  return (
    <NumericStepper
      {...rest}
      value={text}
      error={problem ?? undefined}
      onBlur={() => {
        if (!problem) setTyped(null);
        rest.onBlur?.();
      }}
      onChange={(raw) => {
        const problem = limits ? amountProblem(raw, limits) : null;
        const parsed = problem ? null : parseDecimalInput(limits ? finishedAmount(raw) : raw);
        setTyped({ text: raw, parsed, before: value, problem });
        onValue(parsed);
      }}
    />
  );
}
