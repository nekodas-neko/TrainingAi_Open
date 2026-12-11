import { useState } from 'react';
import { View } from 'react-native';
import {
  AppButton,
  AppText,
  Badge,
  Card,
  Grid,
  Icon,
  Notice,
  Stack,
  StatusIndicator,
  SwitchRow,
} from '../../../shared/ui';
import { BACK_LABEL } from '../../../shared/ui/headerMetrics';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { WorkoutLayout } from '../../workouts/components/WorkoutLayout';
import {
  adherenceTiles,
  effortView,
  liftRows,
  phaseStrip,
  pinPosition,
  planProgressSpec,
  screenBody,
  timelineView,
  type ColumnKind,
  type LiftRowView,
} from '../data/plan-progress-view';
import { usePlanProgress } from '../data/usePlanProgress';
import { HealthViewReady } from '../components/HealthViewReady';
import { PlanStrip } from '../components/PlanStrip';

function useColumnColor() {
  const { theme } = useTheme();
  return (kind: ColumnKind) =>
    kind === 'missed'
      ? theme.status.warning
      : kind === 'deload'
        ? theme.training.phases.deload
        : theme.colors.brand;
}

/** One lift: planned against done over its last sessions, then where it stands. */
function LiftRow({ row }: { row: LiftRowView }) {
  const { theme } = useTheme();
  const color = useColumnColor();
  const columnWidth = theme.spacing.snug;
  const columnHeight = theme.spacing.xxxl + theme.spacing.sm;
  const statusTone =
    row.status?.word === 'On plan'
      ? theme.status.success
      : row.status?.word === 'Behind'
        ? theme.status.warning
        : theme.colors.muted;
  return (
    <Stack
      direction="row"
      align="center"
      gap="md"
      style={{ minHeight: theme.sizes.touchTarget }}
      accessible
      accessibilityLabel={[
        row.name,
        row.next,
        ...row.columns.map((c) => c.label),
        row.status?.word,
      ]
        .filter(Boolean)
        .join('. ')}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText variant="label" numberOfLines={1}>
          {row.name}
        </AppText>
        {row.next && (
          <AppText variant="micro" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
            {row.next}
          </AppText>
        )}
      </View>
      <View style={{ flexDirection: 'row', gap: theme.spacing.xs, alignItems: 'flex-end' }}>
        {row.columns.map((c) => (
          <View
            key={c.key}
            style={{
              width: columnWidth,
              height: columnHeight,
              justifyContent: 'flex-end',
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: theme.colors.muted,
              borderRadius: theme.radii.swatch,
            }}
          >
            <View
              style={{
                height: `${c.fill * 100}%`,
                backgroundColor: color(c.kind),
                borderRadius: theme.radii.swatch,
              }}
            />
          </View>
        ))}
      </View>
      {row.status && (
        <Stack direction="row" align="center" gap="xxs" style={{ minWidth: 76 }}>
          <Icon name={row.status.icon} size={theme.sizes.iconCaption} color={statusTone} />
          <AppText variant="caption" style={{ color: statusTone }}>
            {row.status.word}
          </AppText>
        </Stack>
      )}
    </Stack>
  );
}

export function PlanProgressScreen({
  onBack,
  fromRecap = false,
}: {
  onBack: () => void;
  fromRecap?: boolean;
}) {
  const { theme } = useTheme();
  const [all, setAll] = useState(false);
  const state = usePlanProgress({ all, next: true });
  const progress = state.progress;
  const body = screenBody(state.raw, state.error);
  const timeline = progress ? timelineView(progress.timeline) : null;
  const effort = progress ? effortView(progress.adherence.effortByWeek) : null;
  return (
    <WorkoutLayout
      title="Plan progress"
      onBack={onBack}
      backLabel={fromRecap ? BACK_LABEL : 'Back to Health'}
      actions={
        <StatusIndicator
          label="Plan progress"
          busy={state.loading}
          error={state.error}
          onRetry={state.refresh}
        />
      }
    >
      <HealthViewReady view="week" requests={[planProgressSpec({ all, next: true })]}>
        {progress && timeline && (
          <>
            <Card>
              <Stack direction="row" align="center" justify="space-between" gap="sm">
                <AppText variant="eyebrow" tone="muted" style={{ flex: 1 }}>
                  {timeline.eyebrow}
                </AppText>
                <Badge label={timeline.totalWeeksBadge} />
              </Stack>
              <PlanStrip
                segments={phaseStrip(progress.timeline)}
                pin={pinPosition(progress.timeline)}
                overrun={!!timeline.overrun}
              />
              <Stack direction="row" align="center" justify="space-between" gap="sm">
                <AppText variant="subheading" style={{ flex: 1 }}>
                  {timeline.heading}
                </AppText>
                {timeline.overrun && <Badge label={timeline.overrun.badge} tone="checkin" />}
              </Stack>
              {timeline.overrun ? (
                <Stack direction="row" align="flex-start" gap="xs">
                  <Icon name="alert" size={theme.sizes.iconCompact} color={theme.status.warning} />
                  <AppText variant="caption" style={{ flex: 1 }}>
                    {timeline.overrun.line}
                  </AppText>
                </Stack>
              ) : null}
              <AppText variant="caption" tone="muted">
                {timeline.nextLine.map((run, i) => (
                  <AppText
                    key={i}
                    variant="caption"
                    tone={run.bold ? 'text' : 'muted'}
                    style={run.bold ? { fontWeight: '700' } : undefined}
                  >
                    {run.text}
                  </AppText>
                ))}
              </AppText>
            </Card>
            <Grid columns={3} gap="sm">
              {adherenceTiles(progress.adherence).map((tile) => (
                <Card key={tile.label} style={{ flex: 1, padding: theme.spacing.md }}>
                  <AppText
                    variant="figureValue"
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    {tile.value}
                  </AppText>
                  <AppText variant="label">{tile.label}</AppText>
                  <AppText variant="micro" tone="muted">
                    {tile.caption}
                  </AppText>
                </Card>
              ))}
            </Grid>
            <Card>
              <Stack gap="xxs">
                <AppText variant="subheading">Planned against done</AppText>
                <AppText variant="micro" tone="muted">
                  last 4 sessions
                </AppText>
              </Stack>
              {liftRows(progress, state.unitOf).map((row) => (
                <LiftRow key={row.name} row={row} />
              ))}
              {progress.lifts.length === 0 && (
                <AppText variant="caption" tone="muted">
                  No lifts to show yet.
                </AppText>
              )}
              <SwitchRow label="All lifts" value={all} onValueChange={setAll} />
            </Card>
            <Card>
              <AppText variant="subheading">How the sets felt</AppText>
              {effort && effort.total > 0 ? (
                <>
                  <View
                    accessible
                    accessibilityLabel={effort.parts.map((p) => `${p.label} ${p.count}`).join(', ')}
                    style={{
                      flexDirection: 'row',
                      height: theme.spacing.md,
                      borderRadius: theme.radii.pill,
                      overflow: 'hidden',
                      gap: theme.spacing.xxs,
                    }}
                  >
                    {effort.parts
                      .filter((p) => p.count > 0)
                      .map((p) => (
                        <View
                          key={p.key}
                          style={{
                            flex: p.fraction,
                            backgroundColor:
                              p.key === 'harder'
                                ? theme.status.warning
                                : p.key === 'easier'
                                  ? theme.status.info
                                  : theme.colors.brand,
                          }}
                        />
                      ))}
                  </View>
                  <Stack direction="row" justify="space-between" gap="sm">
                    {effort.parts.map((p) => (
                      <Stack key={p.key} direction="row" align="center" gap="xxs">
                        <View
                          style={{
                            width: theme.spacing.sm,
                            height: theme.spacing.sm,
                            borderRadius: theme.radii.swatch,
                            backgroundColor:
                              p.key === 'harder'
                                ? theme.status.warning
                                : p.key === 'easier'
                                  ? theme.status.info
                                  : theme.colors.brand,
                          }}
                        />
                        <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                          {p.label} {p.count}
                        </AppText>
                      </Stack>
                    ))}
                  </Stack>
                </>
              ) : (
                <AppText variant="caption" tone="muted">
                  No effort answers in this block yet.
                </AppText>
              )}
            </Card>
          </>
        )}
        {body === 'error' && (
          <Stack gap="sm">
            <Notice title="Plan progress" message={state.error ?? 'Could not load.'} error />
            <AppButton title="Try again" variant="secondary" onPress={state.refresh} />
          </Stack>
        )}
        {body === 'no-plan' && (
          <Notice title="No AI plan" message="Plan progress shows once you train on an AI program." />
        )}
        {body === 'baseline' && (
          <Notice title="Plan progress" message="Plan progress appears once the baseline is done." />
        )}
      </HealthViewReady>
    </WorkoutLayout>
  );
}
