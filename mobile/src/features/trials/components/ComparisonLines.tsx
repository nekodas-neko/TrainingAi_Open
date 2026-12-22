import { Stack } from '../../../shared/ui';
import { SpokenRow } from './SpokenRow';

/**
 * The label and value lines of one comparison, one per row so the values line up on the right. Each row is one TalkBack
 * stop that reads "label: value" (#4825).
 */
export function ComparisonLines({ lines }: { lines: readonly { label: string; text: string }[] }) {
  return (
    <Stack gap="xs">
      {lines.map((line) => (
        <SpokenRow key={line.label} label={line.label} text={line.text} labelProps={{ tone: 'muted' }} />
      ))}
    </Stack>
  );
}
