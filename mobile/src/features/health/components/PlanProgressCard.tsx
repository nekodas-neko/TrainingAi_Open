import { Card, Icon, AppButton, AppText, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { recapCardView } from '../data/plan-progress-view';
import { usePlanProgress } from '../data/usePlanProgress';
import { PlanStrip } from './PlanStrip';

/**
 * 3A: on the post-workout recap, what this workout changes next time (#3901). One row per lift the
 * session read moved, with its reason; lifts that stay on plan are left out. Nothing is drawn with no
 * AI program or nothing changing, and nothing here ever blocks the recap.
 */
export function PlanProgressCard({ onOpen }: { onOpen: () => void }) {
  const { theme } = useTheme();
  const { raw, unitOf, progress } = usePlanProgress({ next: true });
  const card = recapCardView(raw, unitOf);
  if (!card || !progress) return null;
  const icon = { up: 'up', down: 'down', hold: 'minus' } as const;
  return (
    <Card style={{ width: '100%', maxWidth: theme.sizes.summaryWidth }}>
      <Stack gap="xxs">
        <AppText variant="eyebrow" tone="muted">
          {card.eyebrow}
        </AppText>
        <AppText variant="subheading">{card.heading}</AppText>
      </Stack>
      <PlanStrip
        segments={card.strip}
        pin={card.pin}
        overrun={progress.timeline.overrunWeeks > 0}
        labels={false}
        height={theme.spacing.sm}
      />
      {card.rows.map((row) => (
        <Stack key={row.name} gap="xxs">
          <Stack direction="row" align="center" justify="space-between" gap="sm">
            <AppText variant="label" numberOfLines={1} style={{ flex: 1 }}>
              {row.name}
            </AppText>
            <Stack direction="row" align="center" gap="xxs">
              <Icon name={icon[row.direction]} size={theme.sizes.iconCaption} tone="muted" />
              <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                {row.change}
              </AppText>
            </Stack>
          </Stack>
          <AppText variant="finePrint" tone="muted">
            {row.reason}
          </AppText>
        </Stack>
      ))}
      <AppButton title="See the whole plan" variant="secondary" onPress={onOpen} />
    </Card>
  );
}
