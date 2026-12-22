import { useState } from 'react';
import { NumericStepper } from '../../../shared/ui/NumericStepper';
import { applyTypedQuantity, quantityBoxText, type QtyUnit, type TypedQuantity } from '../data/quantities';

// A servings or grams box that keeps the typed text. `shown` is the stored quantity in the box's unit;
// it takes over again on blur (clamped) or when the quantity is changed from outside the box.
export function QuantityStepper({
  label,
  shown,
  quantity,
  unit,
  servingSizeG,
  min,
  max,
  step,
  onQuantity,
}: {
  label: string;
  shown: string;
  quantity: number;
  unit: QtyUnit;
  servingSizeG: number | null | undefined;
  min: number;
  max: number;
  step: number;
  onQuantity: (quantity: number) => void;
}) {
  const [typed, setTyped] = useState<TypedQuantity | null>(null);
  // The typed text stands while the quantity and unit are the ones it produced; any other change takes over.
  const showing = quantityBoxText(typed, quantity, unit, shown);
  return (
    <NumericStepper
      label={label}
      value={showing}
      min={min}
      max={max}
      step={step}
      onBlur={() => setTyped(null)}
      onChange={(raw) => {
        const next = applyTypedQuantity(raw, unit, servingSizeG, quantity);
        onQuantity(next.quantity);
        setTyped({ ...next, unit });
      }}
    />
  );
}
