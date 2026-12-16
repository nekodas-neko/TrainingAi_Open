import { useState } from 'react';
import { InlineRetry } from '../components/InlineRetry';
import { StoredFailedCard } from '../components/StoredFailedCard';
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
import { TrialOff } from '../components/TrialOff';
import { ESTIMATES_UNREADABLE_NOTE, defaultPlateUnit, estimatesUnreadable, percentTable, weightText, weightedRecords, type PlateUnit } from '../data/plates-trial';
import {
  LADDER_KEY,
  LADDER_LOCAL_NOTE,
  LADDER_NOTE,
  LADDER_RANGE_TEXT,
  MAX_STEPS,
  PLATE_SETS,
  defaultLadder,
  draftsFrom,
  ladderFromDrafts,
  parseWorking,
  readLadder,
  saveLadder,
  warmupLadder,
  type Step,
  type StepDraft,
} from '../data/warmup-ladder';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

const UNITS = [
  { label: 'kg', value: 'kg' },
  { label: 'lb', value: 'lb' },
] as const;
const TOP_LIFTS = 4;
/** The reps a picked lift’s working weight is taken at, through the same percent table the Plate loader shows. */
const PICK_REPS = 5;

/** The ladder's rows as boxes. A change is saved the moment every row reads as a whole, valid step. */
function LadderEditor({ steps, onChange }: { steps: Step[]; onChange: (steps: Step[]) => void }) {
  const [drafts, setDrafts] = useState<StepDraft[]>(() => draftsFrom(steps));
  const apply = (next: StepDraft[]) => {
    setDrafts(next);
    const valid = ladderFromDrafts(next);
    if (valid) onChange(valid);
  };
  return (
    <Stack gap="sm">
      {drafts.map((draft, index) => (
        <Stack key={index} direction="row" gap="sm" align="flex-end">
          <TextField
            style={{ flex: 1 }}
            label={`Step ${index + 1} percent`}
            value={draft.percent}
            keyboardType="number-pad"
            onChangeText={(text) => apply(drafts.map((d, i) => (i === index ? { ...d, percent: text } : d)))}
          />
          <TextField
            style={{ flex: 1 }}
            label={`Step ${index + 1} reps`}
            value={draft.reps}
            keyboardType="number-pad"
            onChangeText={(text) => apply(drafts.map((d, i) => (i === index ? { ...d, reps: text } : d)))}
          />
          {drafts.length > 1 ? (
            <AppButton title="Remove" variant="surface" accessibilityLabel={`Remove step ${index + 1}`} onPress={() => apply(drafts.filter((_, i) => i !== index))} />
          ) : null}
        </Stack>
      ))}
      {ladderFromDrafts(drafts) === null ? <AppText tone="muted">{LADDER_RANGE_TEXT}</AppText> : null}
      <Stack direction="row" gap="sm">
        {drafts.length < MAX_STEPS ? (
          <AppButton title="Add a step" variant="surface" onPress={() => apply([...drafts, { percent: '50', reps: '5' }])} />
        ) : null}
        <AppButton
          title="Reset to default"
          variant="surface"
          onPress={() => {
            const fresh = defaultLadder();
            setDrafts(draftsFrom(fresh));
            onChange(fresh);
          }}
        />
      </Stack>
    </Stack>
  );
}

/**
 * Trial: warm-up sets for a working weight, rounded to the bar and plates. A calculator: it writes nothing to
 * a workout. The ladder the person edits is kept on this phone and stays when the Trial is switched off.
 */
export function WarmUpLadderTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('warm-up-ladder', today);
  const records = useTrialResource(recordsSpec, gate);
  const library = useTrialResource(librarySpec, gate);
  const stored = useTrialStored<Step[]>(LADDER_KEY, readLadder, saveLadder, defaultLadder);
  const unitOfLift = useWeightUnitsByName();
  const [chosenUnit, setUnit] = useState<PlateUnit | null>(null);
  const [barChoice, setBarChoice] = useState(0);
  const [working, setWorking] = useState('');
  const lifts = weightedRecords(records.data?.records ?? [], library.data?.exercises ?? [], TOP_LIFTS);
  const unit = chosenUnit ?? defaultPlateUnit(lifts, unitOfLift);
  const bar = PLATE_SETS[unit].bars[barChoice] ?? PLATE_SETS[unit].bars[0];
  const workingValue = parseWorking(working);
  const ladder = workingValue === null ? null : warmupLadder(workingValue, unit, bar, stored.value);
  const refresh = () => {
    records.refresh();
    library.refresh();
  };
  return (
    <PageLayout
      title="Warm-up ladder"
      subtitle="Trial"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Warm-up ladder" busy={records.loading || library.loading} error={records.data ? records.error : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate !== 'on' ? (
            gate === 'off' ? <TrialOff /> : <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} />
          ) : !stored.loaded ? (
            <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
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
                <TextField
                  label={`Working weight (${unit})`}
                  value={working}
                  onChangeText={setWorking}
                  keyboardType="decimal-pad"
                  placeholder="Weight"
                />
                {working.trim() !== '' && workingValue === null ? <AppText tone="muted">Enter a weight above 0 and up to 1000.</AppText> : null}
                {estimatesUnreadable(records, library) ? <InlineRetry message={ESTIMATES_UNREADABLE_NOTE} onRetry={refresh} /> : null}
                {lifts.length > 0 ? (
                  <Stack gap="sm">
                    <AppText variant="caption" tone="muted">
                      Or take the weight you could lift for {PICK_REPS} reps from a lift’s estimated one-rep max
                    </AppText>
                    {lifts.map((lift) => {
                      const row = percentTable(unit === 'kg' ? lift.estimated1rm : kgToLbs(lift.estimated1rm), unit).rows.find((r) => r.reps === PICK_REPS);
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
              </Card>
              {ladder ? (
                ladder.kind === 'too-light' ? (
                  <Card>
                    <AppText tone="muted">{ladder.message}</AppText>
                  </Card>
                ) : (
                  <Card>
                    <AppText variant="heading">Warm-up sets</AppText>
                    <AppText variant="caption" tone="muted">{ladder.summary}</AppText>
                    {ladder.rows.map((row) => (
                      <Stack key={row.key} gap="xs" accessible accessibilityLabel={row.label}>
                        <Stack direction="row" justify="space-between">
                          <AppText variant="label">{row.title}</AppText>
                          <AppText variant="label" style={{ fontVariant: ['tabular-nums'] }}>{row.value}</AppText>
                        </Stack>
                        <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                          {row.barOnly ? 'The empty bar' : row.plates}
                        </AppText>
                      </Stack>
                    ))}
                  </Card>
                )
              ) : null}
              <Card>
                <AppText variant="heading">Your ladder</AppText>
                <LadderEditor steps={stored.value} onChange={stored.change} />
                {stored.saveFailed ? (
                  <AppText variant="caption" tone="danger" accessibilityRole="alert">
                    Couldn’t save that on this phone. Try again.
                  </AppText>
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
