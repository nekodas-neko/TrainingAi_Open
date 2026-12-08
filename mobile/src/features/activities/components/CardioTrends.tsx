import { deviceHealthName } from "../../../integrations/device-health/platform";
import { useState } from "react";
import { View } from "react-native";
import { zoneStacksUnmeasured } from "@trainingai/shared/health/cardio-trends";
import {
  AppText,
  Card,
  Legend,
  LineChart,
  SegmentedControl,
  StableContent,
  StackedBarChart,
  StatusIndicator,
} from "../../../shared/ui";
import { centredOverlayTop } from "../../../shared/ui/touchSlop";
import { useTheme } from "../../../shared/theme/ThemeProvider";
import { useWorkoutResource } from "../../workouts/data/WorkoutDataProvider";
import { cardioTrendsSpec } from "../data/models";
import { weeklyZoneBars, zoneLegend } from "../data/cardio-view";
import { formatDateDisplay } from "@trainingai/shared/date-utils";
export function CardioTrends() {
  const state = useWorkoutResource(cardioTrendsSpec),
    data = state.data;
  const { theme } = useTheme();
  const [view, setView] = useState("zones");
  const efficiency = data?.efficiencyCurve ?? [];
  const paceValues = efficiency.map((p) => p.avgPaceSecPerKm);
  const maxPace = Math.max(1, ...paceValues),
    minPace = Math.min(...paceValues);
  const hrPoints = efficiency.map((p, i) => ({
    x: i,
    label: formatDateDisplay(p.date, "short"),
    value: p.avgHr,
  }));
  return (
    <Card>
      {/* The status is drawn over the heading line, not as a row of its own: an idle 48 px slot
          under the chart was the empty band at the bottom of the card (#2934). */}
      <View>
        <AppText variant="eyebrow" tone="muted">
          Trends
        </AppText>
        {(state.refreshing || state.error) && (
          <View
            style={{
              position: "absolute",
              right: 0,
              top: centredOverlayTop(
                theme.typography.eyebrow.lineHeight ?? theme.sizes.touchTarget,
                theme.sizes.touchTarget,
              ),
            }}
          >
            <StatusIndicator
              label="Cardio trends"
              error={state.error}
              busy={state.refreshing}
              onRetry={state.refresh}
            />
          </View>
        )}
      </View>
      <SegmentedControl
        label="Cardio trend"
        value={view}
        onChange={setView}
        options={[
          { value: "zones", label: "Zone minutes" },
          { value: "efficiency", label: "Efficiency" },
          { value: "cadence", label: "Cadence" },
        ]}
      />
      {/* The current app's three views are each their own h-40 box, so one tab never keeps another's
          height. Keyed by view, the reserve is measured afresh on each tab instead of holding the
          tallest one seen, which left an empty band under the zone bars (#2934). */}
      <StableContent
        key={view}
        minHeight={theme.sizes.hrChartHeight}
        loading={!data && state.loading}
      >
        {!data ? (
          <AppText tone="muted">Could not load your trends.</AppText>
        ) : view === "zones" ? (
          zoneStacksUnmeasured(
            data.weeklyZoneStacks.map((row) => ({
              ...row,
              seconds: row.seconds as [number, number, number, number, number],
            })),
            data.hasHrSource,
          ) ? (
            <AppText variant="caption" tone="muted">
              No heart-rate data yet. Connect {deviceHealthName}, then record a
              workout.
            </AppText>
          ) : data.weeklyZoneStacks.length ? (
            <>
              <StackedBarChart
                label="Weekly zone minutes"
                unit="min"
                gridlines
                yAxis
                compactAxisLabels
                // zone-stack-chart.tsx is one h-40 box with its x ticks inside it.
                height={
                  theme.sizes.hrChartHeight -
                  (theme.typography.axisTick.lineHeight ?? 0)
                }
                tickCount={4}
                bars={weeklyZoneBars(data.weeklyZoneStacks, theme.hrZoneColors)}
              />
              <Legend items={zoneLegend(theme.hrZoneColors)} />
            </>
          ) : (
            <AppText tone="muted">
              Not enough history yet — keep logging zone minutes.
            </AppText>
          )
        ) : view === "efficiency" ? (
          efficiency.length ? (
            <>
              <LineChart
                label="Average heart rate and pace"
                points={hrPoints}
                interactive
                readable
                gridlines
                yAxis
                height={theme.sizes.hrChartHeight}
                tickCount={4}
                fill
                color={theme.tones.heart.foreground}
                series={[
                  {
                    label: "Pace (sec/km, faster is higher)",
                    color: theme.colors.brand,
                    domain: [-maxPace, -minPace],
                    points: efficiency.map((p, i) => ({
                      x: i,
                      value: -p.avgPaceSecPerKm,
                    })),
                  },
                ]}
              />
              <AppText variant="micro" tone="muted">
                Falling HR at a similar (or faster) pace over time means better
                aerobic efficiency.
              </AppText>
            </>
          ) : (
            <AppText tone="muted">No runs with HR data yet.</AppText>
          )
        ) : data.cadenceTrend.length ? (
          <LineChart
            label="Run cadence (spm)"
            points={data.cadenceTrend.map((row) => ({
              label: formatDateDisplay(row.date, "short"),
              value: row.cadenceSpm,
            }))}
            interactive
            readable
            gridlines
            yAxis
            height={theme.sizes.hrChartHeight}
            tickCount={4}
            fill
          />
        ) : (
          <AppText tone="muted">No cadence readings yet.</AppText>
        )}
      </StableContent>
    </Card>
  );
}
