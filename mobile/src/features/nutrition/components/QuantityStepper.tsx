import { useEffect, useRef, useState } from 'react';
import { amountToShow } from '@trainingai/shared/nutrition/quantity-bounds';
import { useReportProblem } from '../../../shared/amount-blocked';
import { NumericStepper } from '../../../shared/ui/NumericStepper';
import { applyTypedQuantity, quantityBoxText, quantityLimits, type QtyUnit, type TypedQuantity } from '../data/quantities';

// A servings or grams box that keeps the typed text. It shows the stored quantity in the box's unit;
// that takes over again on blur, unless the text cannot be used: then it stays, with the reason under
// it, and `onProblem` tells the sheet to hold its button (#5343).
export function QuantityStepper({
  label,
  quantity,
  unit,
  servingSizeG,
  step,
  onQuantity,
  onProblem,
}: {
  label: string;
  quantity: number;
  unit: QtyUnit;
  servingSizeG: number | null | undefined;
  step: number;
  onQuantity: (quantity: number) => void;
  onProblem: (blocked: boolean) => void;
}) {
  const [typed, setTyped] = useState<TypedQuantity | null>(null);
  const shown = String(amountToShow(quantity, unit === 'g' ? (servingSizeG ?? NaN) : 1));
  // The typed text stands while the quantity and unit are the ones it produced; any other change takes over.
  const showing = quantityBoxText(typed, quantity, unit, shown);
  const problem = typed && typed.quantity === quantity && typed.unit === unit ? typed.problem : null;
  useReportProblem(!!problem, onProblem);
  const { min, max } = quantityLimits(unit, servingSizeG);
  return (
    <NumericStepper
      label={label}
      value={showing}
      error={problem ?? undefined}
      min={min}
      // + stops at 5,000 g, as it did; a typed amount is held to the store's limit only.
      max={unit === 'g' && max > 0 ? Math.min(5000, max) : max || 5000}
      step={step}
      onBlur={() => {
        if (!problem) setTyped(null);
      }}
      onChange={(raw) => {
        const next = applyTypedQuantity(raw, unit, servingSizeG, quantity);
        onQuantity(next.quantity);
        setTyped({ ...next, unit });
      }}
    />
  );
}
