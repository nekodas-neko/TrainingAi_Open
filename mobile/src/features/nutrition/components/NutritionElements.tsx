import { formatCount, formatKcal } from '@trainingai/shared/format/number';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { macroCalorieWarning } from '@trainingai/shared/nutrition/scan-totals';
import { View } from 'react-native';
import {
  AppButton,
  AppText,
  Disclosure,
  Grid,
  Icon,
  NumericStepper,
  Stack,
  StatusIndicator,
  TargetBars,
  TextField,
} from '../../../shared/ui';
import type { Food } from '../data/models';
import { useNutrition, useNutritionBusy } from '../data/NutritionProvider';
export const macroKeys = ['calories', 'proteinG', 'carbsG', 'fatG'] as const;
export function MacroComparison({
  actual,
  target,
  label,
}: {
  actual: Pick<Food, 'calories' | 'proteinG' | 'carbsG' | 'fatG'> | null;
  target: {
    targetCalories: number;
    targetProteinG: number;
    targetCarbsG: number;
    targetFatG: number;
  };
  label: string;
}) {
  const { theme } = useTheme();
  return (
    <TargetBars
      label={label}
      rows={[
        {
          label: 'Calories',
          actual: actual?.calories ?? null,
          target: target.targetCalories,
          unit: 'kcal',
          color: theme.colors.brand,
        },
        {
          label: 'Protein',
          actual: actual?.proteinG ?? null,
          target: target.targetProteinG,
          unit: 'g',
          color: theme.macros.protein,
        },
        {
          label: 'Carbs',
          actual: actual?.carbsG ?? null,
          target: target.targetCarbsG,
          unit: 'g',
          color: theme.macros.carbs,
        },
        {
          label: 'Fat',
          actual: actual?.fatG ?? null,
          target: target.targetFatG,
          unit: 'g',
          color: theme.macros.fat,
        },
      ]}
    />
  );
}
export type NutritionFields = Record<string, string>;
export function MacroLine({
  value,
  portion = 1,
}: {
  value: Pick<Food, 'calories' | 'proteinG' | 'carbsG' | 'fatG'>;
  portion?: number;
}) {
  const { theme } = useTheme();
  return (
    <Stack direction="row" wrap justify="space-between">
      {(['proteinG', 'carbsG', 'fatG'] as const).map((key, i) => (
        <AppText
          key={key}
          variant="micro"
          style={{
            color: [theme.macros.protein, theme.macros.carbs, theme.macros.fat][i],
          }}
        >
          {['P', 'C', 'F'][i]} {Math.round(value[key] * portion)} g
        </AppText>
      ))}
      <AppText variant="caption">{formatKcal(value.calories * portion)}</AppText>
    </Stack>
  );
}
/**
 * The line under a meal's foods: the three macros in words. No calories: the meal's header has them
 * (#4394). Each word carries its macro's colour; the name is there, so colour is not the only sign.
 */
export function MealMacroLine({ value }: { value: Pick<Food, 'proteinG' | 'carbsG' | 'fatG'> }) {
  const { theme } = useTheme();
  const colors = [theme.macros.protein, theme.macros.carbs, theme.macros.fat];
  return (
    <AppText variant="micro" tone="muted">
      {(['proteinG', 'carbsG', 'fatG'] as const).map((key, i) => (
        <AppText key={key} variant="micro" tone="muted">
          {i > 0 ? ' · ' : ''}
          <AppText variant="micro" style={{ color: colors[i] }}>
            {['Protein', 'Carbs', 'Fat'][i]} {Math.round(value[key])} g
          </AppText>
        </AppText>
      ))}
    </AppText>
  );
}
/**
 * The stated calories do not match the stated macros: the current app's warning
 * (components/nutrition/macro-calorie-warning.tsx). It warns and offers the Atwater figure; the
 * calories only change on the person's tap.
 */
export function MacroCalorieWarning({
  value,
  onUseMacroCalories,
}: {
  value: NutritionFields;
  onUseMacroCalories: (calories: number) => void;
}) {
  const { theme } = useTheme();
  const calories = Number(value.calories ?? '');
  const warning = macroCalorieWarning({
    calories,
    proteinG: Number(value.proteinG ?? ''),
    carbsG: Number(value.carbsG ?? ''),
    fatG: Number(value.fatG ?? ''),
  });
  if (!warning) return null;
  const amber = theme.status.warning;
  return (
    <View
      accessibilityRole="alert"
      style={{
        borderWidth: 1,
        borderColor: `${amber}66`,
        backgroundColor: `${amber}1a`,
        borderRadius: theme.radii.control,
        padding: theme.spacing.md,
        gap: theme.spacing.sm,
      }}
    >
      <Stack direction="row" gap="xs" align="flex-start">
        <Icon name="alert" color={amber} size={14} />
        <AppText variant="label" style={{ flex: 1 }}>
          These macros come to {formatKcal(warning.fromMacros)}, not {formatCount(calories)}.
        </AppText>
      </Stack>
      <AppText variant="caption" tone="muted">
        Food databases are filled in field by field, so one number can be wrong while the rest are
        right. Check the label — high-fibre foods are legitimately a little out.
      </AppText>
      <AppButton
        title={`Use ${formatKcal(warning.fromMacros)}`}
        variant="neutral"
        onPress={() => onUseMacroCalories(warning.fromMacros)}
      />
    </View>
  );
}
export function NutritionFieldsForm({
  value,
  onChange,
  calorieCheck = false,
}: {
  value: NutritionFields;
  onChange: (value: NutritionFields) => void;
  /** The logger's Review step: warn when the calories and the macros disagree. */
  calorieCheck?: boolean;
}) {
  const set = (key: string, text: string) => onChange({ ...value, [key]: text });
  return (
    <Stack gap="md">
      <TextField
        label="Food name"
        value={value.name ?? ''}
        onChangeText={(text) => set('name', text)}
      />
      <TextField
        label="Brand (optional)"
        value={value.brand ?? ''}
        onChangeText={(text) => set('brand', text)}
      />
      <NumericStepper
        label="Serving size (g)"
        value={value.servingSizeG ?? '100'}
        min={0.1}
        max={5000}
        step={5}
        onChange={(text) => set('servingSizeG', text)}
      />
      <Grid columns={2}>
        {macroKeys.map((key, i) => (
          <TextField
            key={key}
            label={['Calories (kcal)', 'Protein (g)', 'Carbs (g)', 'Fat (g)'][i]}
            keyboardType="decimal-pad"
            value={value[key] ?? '0'}
            placeholder="0"
            onChangeText={(text) => set(key, text)}
          />
        ))}
      </Grid>
      {calorieCheck && (
        <MacroCalorieWarning
          value={value}
          onUseMacroCalories={(calories) => set('calories', String(calories))}
        />
      )}
      <Disclosure title="Other nutrients">
        <Grid columns={2}>
          {(['fiberG', 'sugarG', 'satFatG', 'sodiumMg'] as const).map((key, i) => (
            <TextField
              key={key}
              label={['Fibre (g)', 'Sugar (g)', 'Saturated fat (g)', 'Sodium (mg)'][i]}
              keyboardType="decimal-pad"
              value={value[key] ?? '0'}
              placeholder="0"
              onChangeText={(text) => set(key, text)}
            />
          ))}
        </Grid>
      </Disclosure>
    </Stack>
  );
}
export function NutritionStatus({ date }: { date?: string }) {
  const n = useNutrition(date);
  const busy = useNutritionBusy();
  const error =
    [...new Set([n.error, ...Object.values(n.errors)].filter(Boolean))].join('\n\n') || null;
  return (
    <StatusIndicator
      label="Nutrition records"
      busy={busy}
      error={error}
      message={
        [n.waiting ? 'Saved on this phone. Waiting to sync.' : null, ...n.setAside]
          .filter(Boolean)
          .join('\n\n') || null
      }
      onDetailsSeen={() => {
        // An error is shown in place of the notices, which then have not been seen.
        if (!error) {
          void n.store?.acknowledgeSetAside().catch(() => {});
        }
      }}
      onRetry={
        error
          ? () => {
              n.refresh(true);
              void n.store?.sync();
            }
          : undefined
      }
    />
  );
}
export function foodFields(food: Partial<Food>): NutritionFields {
  return Object.fromEntries(
    [
      'name',
      'brand',
      'servingSizeG',
      ...macroKeys,
      'fiberG',
      'sugarG',
      'satFatG',
      'sodiumMg',
    ].map((key) => [key, food[key] == null ? '' : String(food[key])]),
  );
}
