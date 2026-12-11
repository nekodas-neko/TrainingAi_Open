import { useState } from 'react';
import { View } from 'react-native';
import { AppButton, AppText, Badge, Card, Icon, PageLayout, Stack, TouchSurface } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useHealthClock } from '../../health/data/HealthDataProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { cardioWeekSpec, runningPlanSpec } from '../data/models';
import {
  CURRENT_PLAN_LABEL,
  PLAN_CHOICE_EYEBROW,
  PLAN_CHOICE_NOTE,
  PLAN_CHOICE_TILES,
  cardioPlanMode,
  currentPlanChoice,
  planChoiceReady,
  planChoiceButton,
  type PlanChoice,
} from '../data/cardio-plan-view';

const paths = ['/api/running-plan', '/api/cardio-week'];

/** "Walk or run", asked first (#3779, 1A). Walking starts at once; Running opens the goal picker. */
export function CardioPlanScreen({
  onBack,
  openRunningGoals,
}: {
  onBack: () => void;
  openRunningGoals: () => void;
}) {
  const { today } = useHealthClock();
  const { theme } = useTheme();
  const state = useWorkoutResource(runningPlanSpec(today));
  const action = useWorkoutAction();
  // Opens on the plan you have; with none it starts on walking, as it always has.
  const current = currentPlanChoice(cardioPlanMode(state.data?.plan));
  const [picked, setPicked] = useState<PlanChoice | null>(null);
  const choice = picked ?? current ?? 'walking';
  // Until the plan read has answered, the screen cannot know what a start would replace.
  const ready = planChoiceReady(state.data);
  const size = theme.sizes.avatar - theme.spacing.sm;
  async function go() {
    if (!ready) return;
    if (choice === current) {
      onBack();
      return;
    }
    if (choice === 'running') {
      openRunningGoals();
      return;
    }
    await action.run(async () => {
      await state.resources!.write('POST', '/api/running-plan', { goalKind: 'walking' }, paths);
      await state.resources!.load(runningPlanSpec(today), true);
      await state.resources!.load(cardioWeekSpec(today), true);
      onBack();
    });
  }
  return (
    <PageLayout title="Cardio plan" scroll onBack={onBack}>
      <AppText variant="eyebrow" tone="muted">
        {PLAN_CHOICE_EYEBROW}
      </AppText>
      {PLAN_CHOICE_TILES.map((tile) => {
        const selected = tile.key === choice;
        return (
          <TouchSurface
            key={tile.key}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => setPicked(tile.key)}
          >
            <Card
              style={{
                borderColor: selected ? theme.colors.brandBorder : theme.colors.border,
                backgroundColor: selected ? theme.colors.brandSurface : theme.colors.surface,
              }}
            >
              <Stack direction="row" align="center" gap="md">
                <View
                  style={{
                    width: size,
                    height: size,
                    borderRadius: theme.radii.control,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: theme.colors.brandSurface,
                  }}
                >
                  <Icon name={tile.key === 'walking' ? 'steps' : 'cardio'} tone="brand" />
                </View>
                <Stack gap="xs" style={{ flex: 1 }}>
                  {tile.key === current && <Badge label={CURRENT_PLAN_LABEL} tone="brand" />}
                  <AppText variant="heading">{tile.title}</AppText>
                  <AppText variant="caption" tone="muted">
                    {tile.caption}
                  </AppText>
                </Stack>
                <View
                  style={{
                    width: theme.sizes.icon,
                    height: theme.sizes.icon,
                    borderRadius: theme.radii.pill,
                    borderWidth: 2,
                    borderColor: selected ? theme.colors.brandBorder : theme.colors.border,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {selected && <Icon name="check" tone="brand" size={theme.sizes.iconSmall - theme.spacing.xs} />}
                </View>
              </Stack>
            </Card>
          </TouchSurface>
        );
      })}
      <AppText variant="caption" tone="muted">
        {PLAN_CHOICE_NOTE}
      </AppText>
      {action.error && (
        <AppText variant="caption" tone="danger">
          {action.error}
        </AppText>
      )}
      {!ready && state.error && (
        <AppText variant="caption" tone="danger">
          {state.error}
        </AppText>
      )}
      <AppButton
        title={planChoiceButton(choice, current)}
        busy={action.busy}
        disabled={!ready}
        onPress={() => void go()}
      />
    </PageLayout>
  );
}
