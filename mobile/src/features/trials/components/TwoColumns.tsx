import { AppText, Card, Stack } from '../../../shared/ui';

export type Column = { heading: string; text: string };

/**
 * One figure of a comparison, its two groups side by side (#4612). The whole card is one TalkBack stop that reads
 * `label`; each side wraps inside its own half, so large type never cuts a figure.
 */
export function TwoColumns({ title, caption, columns, label }: { title: string; caption?: string; columns: readonly Column[]; label: string }) {
  return (
    <Card accessible accessibilityLabel={label}>
      <AppText variant="heading">{title}</AppText>
      {caption ? <AppText variant="caption" tone="muted">{caption}</AppText> : null}
      <Stack direction="row" gap="md" align="flex-start">
        {columns.map((column) => (
          <Stack key={column.heading} gap="xs" style={{ flex: 1 }}>
            <AppText variant="caption" tone="muted">{column.heading}</AppText>
            <AppText style={{ fontVariant: ['tabular-nums'] }}>{column.text}</AppText>
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}
