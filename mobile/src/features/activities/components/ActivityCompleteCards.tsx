import { View } from 'react-native';
import { AppText, Card, LineChart, MetricTile, ProgressBar, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { scaleAlpha } from '../../../shared/theme/alpha';
import type { ActivityCards, CardTile } from '../data/activity-cards';

/** A row of up to three figures; every tile has a value. */
function TileRow({ tiles }: { tiles: CardTile[] }) {
  if (!tiles.length) return null;
  return (
    <Stack direction="row">
      {tiles.map((tile) => (
        <MetricTile key={tile.label} label={tile.label} value={tile.value} unit={tile.unit} />
      ))}
    </Stack>
  );
}

/** Layout A's header: the type, then the day and the time range. */
export function ActivityHeader({ title, when }: Pick<ActivityCards, 'title' | 'when'>) {
  return (
    <Stack gap="xs">
      <AppText variant="heading">{title}</AppText>
      <AppText variant="caption" tone="muted">
        {when}
      </AppText>
    </Stack>
  );
}

/** The hero: steps, where they came from, progress to the day's target, then time, distance, pace. */
export function StepsCard({ cards }: { cards: ActivityCards }) {
  const { steps, tiles } = cards;
  if (!steps && !tiles.length) return null;
  return (
    <Card>
      {steps && (
        <>
          <Stack direction="row" justify="space-between" align="flex-end">
            <View>
              <AppText variant="eyebrow" tone="muted">
                Steps
              </AppText>
              <AppText variant="score" style={{ fontVariant: ['tabular-nums'] }}>
                {steps.value}
              </AppText>
            </View>
            <AppText variant="caption" tone="muted">
              {steps.source}
            </AppText>
          </Stack>
          {steps.target && (
            <Stack gap="xs">
              <ProgressBar value={steps.target.pct} complete={steps.target.pct >= 1} />
              <AppText variant="caption" tone="muted">
                {steps.target.line}
              </AppText>
            </Stack>
          )}
        </>
      )}
      <TileRow tiles={tiles} />
    </Card>
  );
}

/** Average, max and calories; the heart rate over time on its zone bands; time in each zone. */
export function HeartRateCard({ heartRate }: { heartRate: NonNullable<ActivityCards['heartRate']> }) {
  const { theme } = useTheme();
  const { tiles, chart, zones, note } = heartRate;
  const colour = (id: number) => theme.hrZoneColors[id - 1];
  const total = zones?.reduce((sum, row) => sum + row.seconds, 0) ?? 0;
  return (
    <Card>
      <AppText variant="eyebrow" tone="muted">
        Heart rate
      </AppText>
      <TileRow tiles={tiles} />
      {note && (
        <AppText variant="caption" tone="muted">
          {note}
        </AppText>
      )}
      {chart && (
        <LineChart
          label="Heart rate over time"
          unit="bpm"
          points={chart.points}
          domain={chart.domain}
          xDomain={chart.xDomain}
          axisLabels={chart.axisLabels}
          tone="heart"
          dots="none"
          readable
          yAxis
          tickCount={3}
          areas={chart.bands.map((band) => ({
            // The zone's colour at low strength, so the line reads on top of it.
            color: scaleAlpha(colour(band.zone.id), 0.2),
            points: [
              { x: chart.xDomain[0], value: band.from },
              { x: chart.xDomain[1], value: band.from },
              { x: chart.xDomain[1], value: band.to },
              { x: chart.xDomain[0], value: band.to },
            ],
          }))}
        />
      )}
      {zones && (
        <Stack gap="sm">
          <AppText variant="eyebrow" tone="muted">
            Time in zones
          </AppText>
          <View
            accessibilityRole="image"
            accessibilityLabel={zones.map((row) => `Zone ${row.zone.id}, ${row.minutes < 1 ? 'under a minute' : `${row.minutes} minutes`}`).join('. ')}
            style={{
              flexDirection: 'row',
              height: theme.spacing.md,
              borderRadius: theme.radii.pill,
              overflow: 'hidden',
            }}
          >
            {zones.map((row) => (
              <View key={row.zone.id} style={{ flex: row.seconds / total, backgroundColor: colour(row.zone.id) }} />
            ))}
          </View>
          <Stack gap="xs">
            {zones.map((row) => (
              <Stack key={row.zone.id} direction="row" align="center" gap="sm">
                <View
                  style={{
                    width: theme.spacing.md,
                    height: theme.spacing.md,
                    borderRadius: theme.radii.pill,
                    backgroundColor: colour(row.zone.id),
                  }}
                />
                <AppText variant="caption">{`Zone ${row.zone.id} · ${row.label}`}</AppText>
              </Stack>
            ))}
          </Stack>
        </Stack>
      )}
    </Card>
  );
}

/** The average steps per minute and the step-rate line, from the strap's cadence log. */
export function StepRateCard({ stepRate }: { stepRate: NonNullable<ActivityCards['stepRate']> }) {
  const lastSec = stepRate.series[stepRate.series.length - 1].tSec;
  return (
    <Card>
      <Stack direction="row" justify="space-between" align="flex-end">
        <AppText variant="eyebrow" tone="muted">
          Step rate
        </AppText>
        <AppText variant="heading">{`${stepRate.avgSpm} steps/min`}</AppText>
      </Stack>
      <LineChart
        label="Steps per minute over time"
        unit="steps per minute"
        points={stepRate.series.map((p) => ({ label: '', value: p.spm, x: p.tSec / 60 }))}
        xDomain={[0, Math.max(1, lastSec / 60)]}
        axisLabels={['0', `${Math.round(lastSec / 120)} min`, `${Math.round(lastSec / 60)} min`]}
        dots="none"
        readable
        gridlines
      />
    </Card>
  );
}
