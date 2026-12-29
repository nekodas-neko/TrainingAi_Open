import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { leaderboardSpec } from '../../social/data/models';
import { SIZER_NOTE, ownWeek, sizerLimits, sizerSection, sizerWeekSpec, sizerWindows, type OwnWeek } from '../data/challenge-sizer';
import { useTrialResource } from '../data/useTrialResource';
import { ReadFailedCard } from './ReadFailedCard';
import { useRefreshOn } from './useRefreshOn';

/**
 * Figures for choosing a team week's target: your last four finished weeks and each friend's week so far. It
 * starts nothing, sends nothing and suggests no number.
 */
export function TargetFigures({ today, refreshToken }: { today: string; refreshToken: number }) {
  const { theme } = useTheme();
  const windows = sizerWindows(today);
  const board = useTrialResource(leaderboardSpec, 'on');
  const w0 = useTrialResource(sizerWeekSpec(windows[0]), 'on');
  const w1 = useTrialResource(sizerWeekSpec(windows[1]), 'on');
  const w2 = useTrialResource(sizerWeekSpec(windows[2]), 'on');
  const w3 = useTrialResource(sizerWeekSpec(windows[3]), 'on');
  const reads = [w0, w1, w2, w3];
  const own = reads.map((read, index) => ownWeek(windows[index], read.data));
  const ready = own.every((week): week is OwnWeek => week !== null) && !!board.data;
  const failedRead = [board, ...reads].some((read) => read.error !== null);
  const anyLoading = [board, ...reads].some((read) => read.loading);
  const refresh = () => {
    board.refresh();
    reads.forEach((read) => read.refresh());
  };
  useRefreshOn(refreshToken, refresh);
  if (!ready) {
    return anyLoading && !failedRead ? (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    ) : (
      <ReadFailedCard failure={[board, ...reads].map((read) => read.error)} title="Couldn’t load the figures" loading={board.refreshing} onRetry={refresh} />
    );
  }
  const sections = (['sessions', 'volume'] as const).map((metric) => sizerSection(metric, own as OwnWeek[], board.data!.entries));
  return (
    <Stack gap="md">
              {sections.map((section) => (
                <Card key={section.metric}>
                  <Stack gap="xs" accessible accessibilityLabel={section.spoken}>
                    <AppText variant="heading">{section.title}</AppText>
                    {section.lines.map((line) => (
                      <Stack key={line.key} gap="xs">
                        <AppText variant="caption" tone="muted">
                          {line.heading}
                        </AppText>
                        <AppText style={{ fontVariant: ['tabular-nums'] }}>{line.text}</AppText>
                      </Stack>
                    ))}
                  </Stack>
                </Card>
              ))}
              <AppText variant="caption" tone="muted">
                {sizerLimits()}
              </AppText>
              <AppText variant="caption" tone="muted">
                {SIZER_NOTE}
              </AppText>
    </Stack>
  );
}
