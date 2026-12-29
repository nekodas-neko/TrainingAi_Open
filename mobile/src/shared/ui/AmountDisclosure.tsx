import { useCallback, type ComponentProps, type ReactNode } from 'react';
import { useAmountBlocked } from '../amount-blocked';
import { Disclosure } from './Disclosure';

// #5343. A section holding amount boxes. Closing it takes the boxes away, and with them the refused
// text and the hold on the sheet's button, so it stays open while one of them holds a refused amount.
// `children` gets the report its boxes use.
export function AmountDisclosure({
  onProblem,
  children,
  ...rest
}: Omit<ComponentProps<typeof Disclosure>, 'children' | 'keepOpen'> & {
  onProblem: (blocked: boolean) => void;
  children: (onProblem: (blocked: boolean) => void) => ReactNode;
}) {
  const [blocked, own] = useAmountBlocked();
  const report = useCallback(
    (value: boolean) => {
      own(value);
      onProblem(value);
    },
    [own, onProblem],
  );
  return (
    <Disclosure {...rest} keepOpen={blocked}>
      {children(report)}
    </Disclosure>
  );
}
