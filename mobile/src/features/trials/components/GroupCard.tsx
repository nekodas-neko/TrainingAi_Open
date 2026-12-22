import { AppText, Card, Stack } from '../../../shared/ui';

/**
 * One group of a grouped trial (#4738): its name, how many days (or sessions, or nights) are in it, and each figure
 * on its own line with its own count beside it. The whole card is one TalkBack stop that reads `label`, which says the
 * same words, so nothing is only seen. A withheld group or figure shows "not enough …" and no number.
 */
export function GroupCard({ title, count, lines, label }: { title: string; count: string; lines: string[]; label: string }) {
  return (
    <Card accessible accessibilityLabel={label}>
      <AppText variant="heading">{title}</AppText>
      <AppText variant="caption" tone="muted">{count}</AppText>
      <Stack gap="xs">
        {lines.map((line) => (
          <AppText key={line}>{line}</AppText>
        ))}
      </Stack>
    </Card>
  );
}
