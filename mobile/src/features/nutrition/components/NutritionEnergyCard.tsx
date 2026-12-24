import { formatCount, formatKcal } from '@trainingai/shared/format/number';
import { useRecordedIntake } from '../data/useRecordedIntake';
import { balanceZone, barProgress } from '@trainingai/shared/nutrition/calorie-balance';
import { useState, memo } from 'react';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { bandColor } from '../../../shared/theme/tokens';
import {
  AppButton,
  AppText,
  Card,
  GradientProgressBar,
  Grid,
  IconButton,
  Legend,
  MetricTile,
  ProgressBar,
  SegmentRing,
  Skeleton,
  Stack,
  StableContent,
  StatusIndicator,
} from '../../../shared/ui';
import { energySpec } from '../../health/data/models';
import { resourceWaitingFor } from '../../workouts/data/resource-wait';
import { energyDetailHeight } from '../data/reserved-heights';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { balanceProvenance, budgetLine, earnedChipText } from '../data/budget-line';
import { useFoodLogPending, useNutritionBase, useNutritionView } from '../data/NutritionProvider';
import { macroShares } from '@trainingai/shared/nutrition/macro-energy';
import { macroSpoken, nutritionEnergyModel, remainingText } from '../data/energy-model';
function NutritionEnergyCardImpl({ date, onGoals }: { date: string; onGoals: () => void }) {
  const view = useNutritionView(date);
  const { today } = useNutritionBase();
  const pending = useFoodLogPending(date);
  const [info, setInfo] = useState(false);
  const { theme } = useTheme();
  const state = useWorkoutResource(energySpec(date));
  const data = state.data?.date === date ? state.data : null;
  const b = data?.balance;
  const waiting = resourceWaitingFor(state, (d) => d.date === date);
  const resolved = useRecordedIntake(date, b);
  const scaled = data?.macroTargets;
  const { total, goal, remaining, targets } = nutritionEnergyModel({
    totals: view.totals,
    recordedIntake: resolved.intake,
    budgetKcal: b?.budgetKcal,
    targets: view.targets,
    scaledTargets: scaled?.scaled,
  });
  const shares = total ? macroShares(total) : { protein: 0, carbs: 0, fat: 0 };
  const colors = [theme.macros.protein, theme.macros.carbs, theme.macros.fat];
  const fraction = total && goal && goal > 0 ? Math.min(1, total.calories / goal) : 0;
  const provenance = balanceProvenance(b);
  const earnedChip = earnedChipText(b);
  // The band's own colour, always with its label beside it (colour is never the only signal).
  const zone =
    total && goal != null
      ? balanceZone(Math.round(total.calories) - Math.round(goal))
      : { label: b?.zoneLabel ?? 'Calorie balance', color: typeof b?.zoneColor === 'string' ? b.zoneColor : theme.colors.muted };
  return (
    <Card>
      <Stack direction="row" align="center" gap="lg">
        <SegmentRing
          value={fraction}
          label="Calories and macro energy"
          segments={
            Object.values(shares).some((v) => v > 0)
              ? Object.values(shares).map((share, i) => ({ share, color: colors[i] }))
              : [{ share: 1, color: theme.colors.brand }]
          }
        >
          <AppText variant="energyRingValue">
            {total ? formatCount(total.calories) : '—'}
          </AppText>
          <AppText variant="energyRingCaption" tone="muted">
            {goal != null ? `of ${formatCount(goal)}` : 'kcal'}
          </AppText>
        </SegmentRing>
        <Stack gap="md" style={{ flex: 1, minWidth: 0 }}>
          <Stack gap="none">
            <Stack direction="row" align="center" gap="xs">
              {remaining == null && waiting ? (
                <Skeleton style={{ flex: 1, height: theme.typography.caption.lineHeight }} />
              ) : remaining == null ? (
                <AppText variant="caption" tone="muted" style={{ flex: 1 }}>
                  Set a calorie goal to see what’s left
                </AppText>
              ) : (
                <>
                  <AppText variant="remainingValue" style={{ fontVariant: ['tabular-nums'] }}>
                    {remainingText(remaining).value}
                  </AppText>
                  <AppText variant="caption" tone="muted" style={{ flex: 1 }}>
                    {remainingText(remaining).label}
                  </AppText>
                </>
              )}
              <StatusIndicator
                label="Calorie budget"
                busy={state.loading || state.refreshing}
                rereading={data ? state.rereading : null}
                error={state.error}
                message={pending ? 'Budget is saved from before this upload.' : null}
                onRetry={state.refresh}
              />
            </Stack>
            {/* The slot beside "kcal left" is full at 384 dp (its status indicator keeps a touch target),
                so the current app's chip sits on the line under it. */}
            {earnedChip && (
              <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                {earnedChip}
              </AppText>
            )}
          </Stack>
          {/* Plain columns, as the current app draws them (energy-card.tsx MacroColumn): grams over
              target, then the name. The ring's share of each is named by the key under the ring and
              spoken with the column (#4394). */}
          <Stack direction="row" gap="xs">
            {(['proteinG', 'carbsG', 'fatG'] as const).map((key, i) => (
              <Stack
                key={key}
                gap="none"
                align="center"
                style={{ flex: 1, minWidth: 0 }}
                accessible
                accessibilityLabel={macroSpoken(
                  ['Protein', 'Carbs', 'Fat'][i],
                  total ? total[key] : null,
                  targets[key],
                  Object.values(shares)[i],
                )}
              >
                <AppText variant="macroValue" style={{ fontVariant: ['tabular-nums'] }}>
                  {total ? Math.round(total[key]) : '—'}
                  {targets[key] != null && (
                    <AppText variant="macroCaption" tone="muted">
                      /{Math.round(targets[key]!)}
                    </AppText>
                  )}
                  <AppText variant="macroCaption" tone="muted">
                    {' '}
                    g
                  </AppText>
                </AppText>
                <AppText variant="macroCaption" tone="muted">
                  {['Protein', 'Carbs', 'Fat'][i]}
                </AppText>
              </Stack>
            ))}
          </Stack>
        </Stack>
      </Stack>
      <Legend
        decorative
        items={[
          { label: 'Ring: share of calories', shape: 'text' },
          { label: 'Protein', color: colors[0] },
          { label: 'Carbs', color: colors[1] },
          { label: 'Fat', color: colors[2] },
        ]}
      />
      <AppText variant="caption" tone="muted">
        {view.loggingComplete
          ? 'All meals recorded or skipped.'
          : 'Recorded intake so far · unrecorded meals are excluded.'}
      </AppText>
      {(waiting || b) && (
      <StableContent loading={waiting} minHeight={energyDetailHeight(theme)} releaseWhenLoaded>
      {b && (
        <>
          <Stack direction="row" align="center" justify="space-between">
            <AppText
              variant="caption"
              tone={pending ? 'muted' : undefined}
              style={pending ? undefined : { color: bandColor(zone.color, theme.status), fontWeight: '600' }}
            >
              {pending ? 'Budget awaiting upload' : zone.label}
              {date === today ? ' so far' : ''}
            </AppText>
            <IconButton
              icon="info"
              label="How today’s calorie budget is calculated"
              onPress={() => setInfo(!info)}
            />
          </Stack>
          <CalorieProgress intake={total?.calories ?? null} budget={goal} />
          {provenance && (
            <AppText variant="micro" tone="muted">
              {budgetLine(provenance, b, data?.activeBreakdown)}
            </AppText>
          )}
          {info && (
            <Stack>
              <Grid columns={3}>
                <MetricTile
                  label="Eaten"
                  value={total ? formatKcal(total.calories) : null}
                />
                <MetricTile
                  label="Burned"
                  value={
                    b.expenditureKcal == null ? null : formatKcal(b.expenditureKcal)
                  }
                />
                <MetricTile
                  label="Net"
                  value={
                    total && b.expenditureKcal != null
                      ? formatKcal(total.calories - b.expenditureKcal)
                      : null
                  }
                />
              </Grid>
              <AppText variant="caption" tone="muted">
                Resting {formatKcal(b.restingBaseKcal)} ·
                activity {formatKcal(b.activeKcal)}. The
                budget comes from the backend’s energy model.
              </AppText>
              {data?.maintenance && (
                <Stack>
                  <AppText variant="label">
                    {data.maintenance.source === 'calibrated'
                      ? 'Measured maintenance'
                      : 'Estimated maintenance'}{' '}
                    · {formatKcal(data.maintenance.kcal)}
                  </AppText>
                  <AppText variant="caption" tone="muted">
                    {data.maintenance.source === 'calibrated'
                      ? `${data.maintenance.confidence ?? 'Unknown'} confidence · ${data.maintenance.daysLogged} of ${data.maintenance.daysInWindow} days logged. It learns from your logged intake and weight trend.`
                      : (data.maintenance.gapMessage ??
                        'The profile-based estimate is used until there is enough logged history.')}
                  </AppText>
                  {data.maintenance.daysLogged >= 14 &&
                    data.maintenance.weightRateKgPerWeek != null && (
                      <AppText variant="caption" tone="muted">
                        Your recorded weight trend was{' '}
                        {Math.abs(data.maintenance.weightRateKgPerWeek) < 0.1
                          ? 'almost flat'
                          : `${data.maintenance.weightRateKgPerWeek > 0 ? '+' : ''}${data.maintenance.weightRateKgPerWeek} kg/week`}
                        . That trend is an observation; the energy figures are estimates.
                      </AppText>
                    )}
                  {data.maintenance.doseCaveat && (
                    <AppText variant="caption" tone="muted">
                      {data.maintenance.doseCaveat}
                    </AppText>
                  )}
                </Stack>
              )}
              <AppText variant="caption" tone="muted">
                Resting burn excludes habitual movement so measured workouts, activities and
                steps are added once. “On target” means within 150 kcal of the day’s budget.
              </AppText>
              <AppButton title="Nutrition goals" variant="secondary" onPress={onGoals} />
            </Stack>
          )}
        </>
      )}
      </StableContent>
      )}
      {!b && data && data.missingProfileFields.length > 0 && (
        <AppText tone="muted">
          Add {data.missingProfileFields.join(', ')} in your profile to calculate energy
          balance.
        </AppText>
      )}
    </Card>
  );
}

function CalorieProgress({ intake, budget }: { intake: number | null; budget: number | null }) {
  if (intake == null || budget == null) {
    return <ProgressBar value={0} />;
  }
  const p = barProgress({ intakeKcal: intake, budgetKcal: budget });
  return (
    <GradientProgressBar
      value={p.fillPct}
      notch={p.notchPct}
      stops={p.stops}
      label="Calories toward the daily budget"
    />
  );
}

export const NutritionEnergyCard = memo(NutritionEnergyCardImpl);
