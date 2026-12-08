import { useState } from 'react';
import { parseDecimalInput, typedTextStands, type TypedText } from '../decimal-input';
import { NumericStepper } from './NumericStepper';

// A stepper over a number the caller stores. The box keeps what was typed ("1.", "1,5", ""),
// never "NaN"; `onValue` gets the number once the text is finished and null while it is not.
export function DecimalStepper({
  value,
  onValue,
  ...rest
}: {
  value: number;
  onValue: (value: number | null) => void;
} & Omit<React.ComponentProps<typeof NumericStepper>, 'value' | 'onChange'>) {
  const [typed, setTyped] = useState<TypedText | null>(null);
  const text = typedTextStands(typed, value) ? typed!.text : Number.isFinite(value) ? String(value) : '';
  return (
    <NumericStepper
      {...rest}
      value={text}
      onBlur={() => {
        setTyped(null);
        rest.onBlur?.();
      }}
      onChange={(raw) => {
        const parsed = parseDecimalInput(raw);
        setTyped({ text: raw, parsed, before: value });
        onValue(parsed);
      }}
    />
  );
}
