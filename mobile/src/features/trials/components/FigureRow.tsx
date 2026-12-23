import { AppText, Stack } from '../../../shared/ui';

/**
 * One row of a joined Trial: a name with its smaller lines, and its figure on the right. Both sides wrap, so a
 * larger font never cuts a figure. The whole row is one TalkBack stop that reads `label`; inside a button, leave
 * `label` out, so the button is the one stop.
 */
export function FigureRow({ title, value, lines = [], label }: { title: string; value?: string | null; lines?: readonly string[]; label?: string }) {
  return (
    <Stack direction="row" justify="space-between" gap="md" accessible={label !== undefined} accessibilityLabel={label}>
      <Stack gap="xs" style={{ flex: 1 }}>
        <AppText variant="label">{title}</AppText>
        {lines.map((line) => (
          <AppText key={line} variant="caption" tone="muted">{line}</AppText>
        ))}
      </Stack>
      {value ? <AppText style={{ fontVariant: ['tabular-nums'], textAlign: 'right', flexShrink: 1 }}>{value}</AppText> : null}
    </Stack>
  );
}
