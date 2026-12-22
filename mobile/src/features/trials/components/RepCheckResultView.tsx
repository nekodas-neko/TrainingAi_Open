import type { RepCheckResult } from '@trainingai/shared/workout/rep-check/analyse';
import { AppText, Card, Pressable, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { PLATE_NOTE, SCORES_NOTE, UNREADABLE_LINE, repDetail } from '../data/rep-check-result';
import { RepHeightChart } from './RepHeightChart';

/** The Rep check result, chart first (#4906, layout B): the set's shape, a button for each rep, and that rep's figures. */
export function RepCheckResultView({
  result,
  clipMs,
  selected,
  onSelect,
  playing = false,
}: {
  result: RepCheckResult;
  clipMs: number;
  selected: number;
  onSelect: (index: number) => void;
  playing?: boolean;
}) {
  const { theme } = useTheme();
  const rep = result.reps[selected];
  const detail = rep ? repDetail(rep) : null;
  return (
    <Stack gap="md">
      <RepHeightChart result={result} clipMs={clipMs} selected={selected} playing={playing} />
      <Stack direction="row" wrap gap="sm">
        {result.reps.map((each, index) => {
          const chosen = index === selected;
          const score = each.score?.overall;
          return (
            <Pressable
              key={each.number}
              accessibilityRole="button"
              accessibilityState={{ selected: chosen }}
              accessibilityLabel={score === undefined ? `Rep ${each.number}` : `Rep ${each.number}, score ${score}`}
              onPress={() => onSelect(index)}
              style={{
                flexGrow: 1,
                flexBasis: theme.sizes.touchTarget,
                minWidth: theme.sizes.touchTarget,
                minHeight: theme.sizes.button,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderRadius: theme.radii.control,
                borderColor: chosen ? theme.colors.brand : theme.colors.border,
                backgroundColor: chosen ? theme.colors.brandSurface : theme.colors.surface,
              }}
            >
              <AppText variant="micro" tone="muted">{`Rep ${each.number}`}</AppText>
              {score === undefined ? null : <AppText variant="heading">{String(score)}</AppText>}
            </Pressable>
          );
        })}
      </Stack>
      {detail ? (
        <Stack gap="md">
          <Stack direction="row" justify="space-between" align="baseline" wrap>
            <AppText variant="heading" accessibilityRole="header">{detail.title}</AppText>
            {detail.vsBest ? <AppText variant="caption" tone="muted">{detail.vsBest}</AppText> : null}
          </Stack>
          {rep!.readable ? null : <AppText tone="muted">{UNREADABLE_LINE}</AppText>}
          {detail.phases.length > 0 ? (
            <Card padded={false}>
              <Stack direction="row" gap="xs">
                {detail.phases.map((phase) => (
                  <Stack key={phase.label} gap="xs" accessible accessibilityLabel={`${phase.label}: ${phase.value}`} style={{ flex: 1, padding: theme.spacing.sm }}>
                    <AppText variant="micro" tone="muted">{phase.label}</AppText>
                    <AppText variant="label">{phase.value}</AppText>
                  </Stack>
                ))}
              </Stack>
            </Card>
          ) : null}
          {detail.figures.map((figure) => (
            <Stack key={figure.label} direction="row" justify="space-between" gap="md" accessible accessibilityLabel={`${figure.label}: ${figure.value}`}>
              <AppText tone="muted">{figure.label}</AppText>
              <AppText variant="label" style={{ flexShrink: 1, textAlign: 'right' }}>{figure.value}</AppText>
            </Stack>
          ))}
        </Stack>
      ) : null}
      <AppText variant="caption" tone="muted">
        {result.metersPerPixel === null ? SCORES_NOTE : `${SCORES_NOTE} ${PLATE_NOTE}`}
      </AppText>
    </Stack>
  );
}
