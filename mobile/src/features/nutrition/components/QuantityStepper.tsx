import { useState } from 'react';
import { NumericStepper } from '../../../shared/ui/NumericStepper';
import { applyTypedQuantity, type QtyUnit } from '../data/quantities';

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
  const [typed, setTyped] = useState<{ text: string; quantity: number } | null>(null);
  // The typed text stands while the quantity is the one it produced; any other change takes over.
  const showing = typed && typed.quantity === quantity ? typed.text : shown;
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
        setTyped(next);
      }}
    />
  );
}
