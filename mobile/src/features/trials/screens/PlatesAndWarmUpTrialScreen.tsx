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
import { InlineRetry } from '../components/InlineRetry';
import { LadderEditor } from '../components/LadderEditor';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { SpokenRow } from '../components/SpokenRow';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
import {
  ESTIMATES_UNREADABLE_NOTE,
  LOAD_STEP,
  PLATES_DEFAULT_NOTE,
  PLATE_SETS,
  defaultPlateUnit,
  estimatesUnreadable,
  parseEntered,
  percentTable,
  plateLoad,
  platesLine,
  weightText,
  weightedRecords,
  type PlateUnit,
} from '../data/plates-trial';
import {
  LADDER_KEY,
  LADDER_LOCAL_NOTE,
  LADDER_NOTE,
  defaultLadder,
  parseWorking,
  readLadder,
  saveLadder,
  warmupLadder,
  type Step,
} from '../data/warmup-ladder';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

const UNITS = [
  { label: 'kg', value: 'kg' },
  { label: 'lb', value: 'lb' },
] as const;
const TOP_LIFTS = 4;
/** The reps a picked lift’s working weight is taken at, through the same percent table as below it. */
const PICK_REPS = 5;
const tabular = { fontVariant: ['tabular-nums' as const] };

/**
 * Trial: one working weight, its plates per side, the warm-up sets before it and a percent table. A
 * calculator: it writes nothing to a workout. The only reads are the records and exercise library, to offer
 * a lift's estimate. The ladder the person edits is kept on this phone and stays when the Trial is switched off.
 */
export function PlatesAndWarmUpTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('plates-and-warm-up', today);
  const records = useTrialResource(recordsSpec, gate);
  const library = useTrialResource(librarySpec, gate);
  const stored = useTrialStored<Step[]>(LADDER_KEY, readLadder, saveLadder, defaultLadder);
  const unitOfLift = useWeightUnitsByName();
  const [chosenUnit, setUnit] = useState<PlateUnit | null>(null);
  const [barChoice, setBarChoice] = useState(0);
  const [working, setWorking] = useState('');
  const [oneRm, setOneRm] = useState('');
  const [editing, setEditing] = useState(false);
  const lifts = weightedRecords(records.data?.records ?? [], library.data?.exercises ?? [], TOP_LIFTS);
  // Opens on the unit the person logs their lifts in; a tap on the control overrides it for this visit.
  const unit = chosenUnit ?? defaultPlateUnit(lifts, unitOfLift);
  const bar = PLATE_SETS[unit].bars[barChoice] ?? PLATE_SETS[unit].bars[0];
  const workingValue = parseWorking(working);
  const load = workingValue === null ? null : plateLoad(workingValue, unit, bar);
  const ladder = workingValue === null || !stored.loaded || stored.failed ? null : warmupLadder(workingValue, unit, bar, stored.value);
  const oneRmValue = parseEntered(oneRm);
  const table = oneRmValue === null ? null : percentTable(oneRmValue, unit);
  const inUnit = (kg: number) => (unit === 'kg' ? kg : kgToLbs(kg));
  const refresh = () => {
    records.refresh();
    library.refresh();
  };
  return (
    <PageLayout
      title="Plates and warm-up"
      subtitle="Trial · calculator"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Plates and warm-up" busy={records.loading || library.loading} error={records.data ? records.error : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate !== 'on' ? (
            gate === 'off' ? <TrialOff /> : <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
          ) : (
            <>
              <SegmentedControl
                label="Unit"
                options={UNITS}
                value={unit}
                onChange={(next) => {
                  setUnit(next);
                  setBarChoice(0);
                }}
              />
              <Card>
                <AppText variant="heading">Working weight</AppText>
                <SegmentedControl
                  label="Bar"
                  options={PLATE_SETS[unit].bars.map((weight, index) => ({ label: `${weight} ${unit} bar`, value: String(index) }))}
                  value={String(barChoice)}
                  onChange={(value) => setBarChoice(Number(value))}
                />
                <TextField label={`Working weight (${unit})`} value={working} onChangeText={setWorking} keyboardType="decimal-pad" placeholder="Weight" />
                {working.trim() !== '' && workingValue === null ? (
                  <AppText tone="muted">Enter a weight above 0 and up to 1000.</AppText>
                ) : load === null && workingValue !== null ? (
                  <AppText tone="muted">That is less than the empty bar, {weightText(bar, unit)}.</AppText>
                ) : load ? (
                  <>
                    <AppText variant="heading" style={tabular}>
                      {platesLine(load, unit)}
                    </AppText>
                    <AppText variant="caption" tone="muted" style={tabular}>
                      {load.exact
                        ? `On each side of the ${weightText(bar, unit)} bar, for ${weightText(load.achieved, unit)}.`
                        : `On each side of the ${weightText(bar, unit)} bar. The closest load without going over is ${weightText(load.achieved, unit)}.`}
                    </AppText>
                  </>
                ) : null}
                {estimatesUnreadable(records, library) ? <InlineRetry message={ESTIMATES_UNREADABLE_NOTE} onRetry={refresh} what="estimated one-rep maxes" /> : null}
                {lifts.length > 0 ? (
                  <Stack gap="sm">
                    <AppText variant="caption" tone="muted">
                      Or take the weight you could lift for {PICK_REPS} reps from a lift’s estimated one-rep max
                    </AppText>
                    {lifts.map((lift) => {
                      const row = percentTable(inUnit(lift.estimated1rm), unit).rows.find((r) => r.reps === PICK_REPS);
                      return row ? (
                        <AppButton
                          key={lift.exerciseId ?? lift.exerciseName}
                          title={`${lift.exerciseName}: ${weightText(row.weight, unit)}`}
                          variant="surface"
                          onPress={() => setWorking(String(row.weight))}
                        />
                      ) : null;
                    })}
                  </Stack>
                ) : null}
                <AppText variant="caption" tone="muted">{PLATES_DEFAULT_NOTE}</AppText>
              </Card>
              {stored.failed ? (
                <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
              ) : !stored.loaded ? (
                <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
              ) : (
                <Card>
                  <AppText variant="heading">Warm-up sets</AppText>
                  {!ladder ? (
                    <AppText tone="muted">Enter a working weight to build the sets.</AppText>
                  ) : ladder.kind === 'too-light' ? (
                    <AppText tone="muted">{ladder.message}</AppText>
                  ) : (
                    <>
                      <AppText variant="caption" tone="muted">{ladder.summary}</AppText>
                      {ladder.rows.map((row) => (
                        <Stack key={row.key} gap="xs" accessible accessibilityLabel={row.label}>
                          <Stack direction="row" justify="space-between">
                            <AppText variant="label">{row.title}</AppText>
                            <AppText variant="label" style={tabular}>{row.value}</AppText>
                          </Stack>
                          <AppText variant="caption" tone="muted" style={tabular}>
                            {row.barOnly ? 'The empty bar' : row.plates}
                          </AppText>
                        </Stack>
                      ))}
                    </>
                  )}
                  <AppButton
                    title={editing ? 'Done' : 'Change the ladder'}
                    variant="surface"
                    accessibilityState={{ expanded: editing }}
                    onPress={() => setEditing(!editing)}
                  />
                  {editing ? <LadderEditor steps={stored.value} onChange={stored.change} /> : null}
                  {stored.saveFailed ? <SaveFailedNote /> : null}
                </Card>
              )}
              <Card>
                <AppText variant="heading">Percent of your one-rep max</AppText>
                <TextField label={`One-rep max (${unit})`} value={oneRm} onChangeText={setOneRm} keyboardType="decimal-pad" placeholder="Weight" />
                {lifts.length > 0 ? (
                  <Stack gap="sm">
                    <AppText variant="caption" tone="muted">
                      Or use an estimate from your records
                    </AppText>
                    {lifts.map((lift) => (
                      <AppButton
                        key={lift.exerciseId ?? lift.exerciseName}
                        title={`${lift.exerciseName}: ${weightText(inUnit(lift.estimated1rm), unit)}`}
                        variant="surface"
                        onPress={() => setOneRm(String(Math.round(inUnit(lift.estimated1rm) * 10) / 10))}
                      />
                    ))}
                  </Stack>
                ) : null}
                {oneRm.trim() !== '' && oneRmValue === null ? <AppText tone="muted">Enter a weight above 0 and up to 1000.</AppText> : null}
                {table ? (
                  <>
                    {table.rows.map((row) => (
                      <SpokenRow key={row.reps} label={`${row.reps} reps`} text={`${row.percent}% · ${weightText(row.weight, unit)}`} labelProps={{ variant: 'label' }} textProps={{ variant: 'caption', tone: 'muted', style: tabular }} />
                    ))}
                    <AppText variant="caption" tone="muted">
                      Loads are rounded up to the next {weightText(LOAD_STEP[unit], unit)}, the smallest change a pair of plates makes, and use the same rep formula as your estimated one-rep maxes.
                    </AppText>
                  </>
                ) : null}
              </Card>
              <AppText variant="caption" tone="muted">{LADDER_NOTE}</AppText>
              <AppText variant="caption" tone="muted">{LADDER_LOCAL_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
