import { AppText, Stack } from '../../../shared/ui';

/** The label and value lines of one comparison, one per row so the values line up on the right. */
export function ComparisonLines({ lines }: { lines: readonly { label: string; text: string }[] }) {
  return (
    <Stack gap="xs">
      {lines.map((line) => (
        <Stack key={line.label} direction="row" justify="space-between" align="center">
          <AppText tone="muted">{line.label}</AppText>
          <AppText>{line.text}</AppText>
        </Stack>
      ))}
    </Stack>
  );
}
