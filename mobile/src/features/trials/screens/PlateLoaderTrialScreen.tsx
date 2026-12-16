import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { kgToLbs } from '@trainingai/shared/workout/units';
import {
  AppButton,
  AppText,
  Card,
  PageLayout,
  SegmentedControl,
  Skeleton,
  Stack,
  StatusIndicator,
  TabPanel,
  TextField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { librarySpec, recordsSpec } from '../../workouts/data/models';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  PLATES_DEFAULT_NOTE,
  PLATE_SETS,
  defaultPlateUnit,
  LOAD_STEP,
  parseEntered,
  percentTable,
  plateLoad,
  platesLine,
  weightedRecords,
  weightText,
  type PlateUnit,
} from '../data/plates-trial';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

const UNITS = [
  { label: 'kg', value: 'kg' },
  { label: 'lb', value: 'lb' },
] as const;
const TOP_LIFTS = 4;

/**
 * Trial: the plates on each side for a target weight, and a table of percent of a one-rep max for 3 to 10
 * reps. Nothing is saved. The only read is the personal records, to fill in a one-rep max with a tap.
 */
export function PlateLoaderTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('plate-loader', today);
  const records = useTrialResource(recordsSpec, gate);
  const library = useTrialResource(librarySpec, gate);
  const [chosenUnit, setUnit] = useState<PlateUnit | null>(null);
  const unitOfLift = useWeightUnitsByName();
  const [barChoice, setBarChoice] = useState(0);
  const [target, setTarget] = useState('');
  const [oneRm, setOneRm] = useState('');
  const lifts = weightedRecords(records.data?.records ?? [], library.data?.exercises ?? [], TOP_LIFTS);
  // Opens on the unit the person logs their lifts in; a tap on the control overrides it for this visit.
  const unit = chosenUnit ?? defaultPlateUnit(lifts, unitOfLift);
  const bar = PLATE_SETS[unit].bars[barChoice] ?? PLATE_SETS[unit].bars[0];
  const targetValue = parseEntered(target);
  const load = targetValue === null ? null : plateLoad(targetValue, unit, bar);
  const oneRmValue = parseEntered(oneRm);
  const table = oneRmValue === null ? null : percentTable(oneRmValue, unit);
  const refresh = () => {
    records.refresh();
    library.refresh();
  };
  const chooseUnit = (next: PlateUnit) => {
    setUnit(next);
    setBarChoice(0);
  };
  return (
    <PageLayout
      title="Plate loader"
      subtitle="Trial"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Plate loader"
            busy={records.loading || library.loading}
            error={records.data ? records.error : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate !== 'on' ? (
            gate === 'off' ? <TrialOff /> : <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
          ) : (
            <>
              <SegmentedControl label="Unit" options={UNITS} value={unit} onChange={chooseUnit} />
              <Card>
                <AppText variant="heading">Plates per side</AppText>
                <SegmentedControl
                  label="Bar"
                  options={PLATE_SETS[unit].bars.map((weight, index) => ({ label: `${weight} ${unit} bar`, value: String(index) }))}
                  value={String(barChoice)}
                  onChange={(value) => setBarChoice(Number(value))}
                />
                <TextField
                  label={`Target weight (${unit})`}
                  value={target}
                  onChangeText={setTarget}
                  keyboardType="decimal-pad"
                  placeholder="Weight"
                />
                {target.trim() !== '' && targetValue === null ? (
                  <AppText tone="muted">Enter a weight above 0 and up to 1000.</AppText>
                ) : load === null && targetValue !== null ? (
                  <AppText tone="muted">That is less than the empty bar, {weightText(bar, unit)}.</AppText>
                ) : load ? (
                  <>
                    <AppText variant="heading" style={{ fontVariant: ['tabular-nums'] }}>
                      {platesLine(load, unit)}
                    </AppText>
                    <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                      {load.exact
                        ? `On each side of the ${weightText(bar, unit)} bar, for ${weightText(load.achieved, unit)}.`
                        : `On each side of the ${weightText(bar, unit)} bar. The closest load without going over is ${weightText(load.achieved, unit)}.`}
                    </AppText>
                  </>
                ) : null}
                <AppText variant="caption" tone="muted">
                  {PLATES_DEFAULT_NOTE}
                </AppText>
              </Card>
              <Card>
                <AppText variant="heading">Percent of your one-rep max</AppText>
                <TextField
                  label={`One-rep max (${unit})`}
                  value={oneRm}
                  onChangeText={setOneRm}
                  keyboardType="decimal-pad"
                  placeholder="Weight"
                />
                {library.error && !library.data ? (
                  <Stack gap="sm">
                    <AppText variant="caption" tone="muted">
                      Your records could not be loaded, so there are no estimates to pick from.
                    </AppText>
                    <AppButton title="Retry" variant="surface" onPress={library.refresh} />
                  </Stack>
                ) : null}
                {lifts.length > 0 && (
                  <Stack gap="sm">
                    <AppText variant="caption" tone="muted">
                      Or use an estimate from your records
                    </AppText>
                    {lifts.map((lift) => (
                      <AppButton
                        key={lift.exerciseId ?? lift.exerciseName}
                        title={`${lift.exerciseName}: ${weightText(unit === 'kg' ? lift.estimated1rm : kgToLbs(lift.estimated1rm), unit)}`}
                        variant="surface"
                        onPress={() =>
                          setOneRm(String(Math.round((unit === 'kg' ? lift.estimated1rm : kgToLbs(lift.estimated1rm)) * 10) / 10))
                        }
                      />
                    ))}
                  </Stack>
                )}
                {oneRm.trim() !== '' && oneRmValue === null ? (
                  <AppText tone="muted">Enter a weight above 0 and up to 1000.</AppText>
                ) : null}
                {table && (
                  <>
                    {table.rows.map((row) => (
                      <Stack key={row.reps} direction="row" justify="space-between">
                        <AppText variant="label">{row.reps} reps</AppText>
                        <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                          {row.percent}% · {weightText(row.weight, unit)}
                        </AppText>
                      </Stack>
                    ))}
                    <AppText variant="caption" tone="muted">
                      Loads are rounded up to the next {weightText(LOAD_STEP[unit], unit)}, the smallest change a pair of plates makes, and use the same rep formula as your estimated one-rep maxes.
                    </AppText>
                  </>
                )}
              </Card>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
