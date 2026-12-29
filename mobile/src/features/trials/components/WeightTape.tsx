import { failureLine } from '../../../core/sync/clock';
import { useState } from 'react';
import { MEASUREMENT_CM_MAX, MEASUREMENT_CM_MIN, validMeasurementCmOrNull } from '@trainingai/shared/validation/body-metrics';
import { AppButton, AppText, Card, ChipPicker, LineChart, Stack, StateCard, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { spokenCard } from '../data/spoken';
import { TAPE_MEASURES, tapeView, type TapeKey } from '../data/tape-trial';
import { Part, type PartRead } from './Part';

const BODY_PATH = '/api/body-metadata';
export type TapeDraft = { measure: TapeKey; value: string };

/** What was typed as centimetres, or null when it is not a figure a tape could read. */
export function measurementFromInput(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(trimmed) ? validMeasurementCmOrNull(Number(trimmed)) : null;
}

/** Adds one measurement for today, through the account's body figures: the same row the web app writes. */
type SetDraft = (next: TapeDraft | ((current: TapeDraft) => TapeDraft)) => void;

function AddMeasurement({ today, draft, onDraft }: { today: string; draft: TapeDraft; onDraft: SetDraft }) {
  const resources = useWorkoutResources();
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [failure, setFailure] = useState<unknown>(null);
  // Named, since the picker may have moved on to an unsent figure by the time the answer arrives (#5074).
  const [savedLabel, setSavedLabel] = useState('');
  const value = measurementFromInput(draft.value);
  const save = async () => {
    if (value === null || !resources) return;
    setState('saving');
    try {
      await resources.write('POST', BODY_PATH, { localDate: today, [draft.measure]: value }, [BODY_PATH]);
      // The send takes a while: clear only what was sent, never what has been typed or picked since.
      onDraft((current) => (current.measure === draft.measure && current.value === draft.value ? { ...current, value: '' } : current));
      setSavedLabel(TAPE_MEASURES.find(({ key }) => key === draft.measure)!.label);
      setState('saved');
    } catch (error) {
      // What was typed stays, so it can be sent again.
      setFailure(error);
      setState('failed');
    }
  };
  return (
    <Card>
      <AppText variant="heading">Add a measurement</AppText>
      <ChipPicker
        label="Where"
        value={draft.measure}
        options={TAPE_MEASURES.map(({ key, label }) => ({ label, value: key }))}
        onChange={(measure) => measure && onDraft({ ...draft, measure })}
        horizontal
      />
      <TextField
        label="Centimetres, for today"
        value={draft.value}
        onChangeText={(text) => {
          onDraft({ ...draft, value: text });
          setState('idle');
        }}
        keyboardType="decimal-pad"
      />
      {draft.value.trim() !== '' && value === null ? <AppText tone="muted">{`Enter a figure from ${MEASUREMENT_CM_MIN} to ${MEASUREMENT_CM_MAX} cm.`}</AppText> : null}
      {state === 'failed' ? (
        <AppText tone="muted" accessibilityRole="alert">{failureLine(failure, 'The measurement didn’t send. Check your connection and try again.')}</AppText>
      ) : state === 'saved' ? (
        <AppText tone="muted" accessibilityRole="alert">{`${savedLabel} saved for today.`}</AppText>
      ) : null}
      <AppButton title="Add measurement" variant="surface" disabled={value === null || state === 'saving'} onPress={() => void save()} />
    </Card>
  );
}

/** One chart for each tape measurement saved on the account over the last 366 days, and adding one. */
export function WeightTape({
  today,
  body,
  rows,
  draft,
  onDraft,
}: {
  today: string;
  body: PartRead;
  rows: Parameters<typeof tapeView>[0] | null;
  draft: TapeDraft;
  onDraft: SetDraft;
}) {
  const { theme } = useTheme();
  return (
    <>
      <Part reads={[body]} ready={!!rows} title="Couldn’t load your measurements">
        {() => {
          const charts = tapeView(rows!);
          return charts.length === 0 ? (
            <StateCard title="No tape measurements yet" message="Waist, chest, arm, thigh, hip and neck measurements saved on your account will chart here." />
          ) : (
            charts.map((chart) => {
              const count = `${chart.readings === 1 ? `1 reading · ${chart.latestDate}` : `${chart.readings} readings · latest ${chart.latestDate}`}${chart.change ? ` · ${chart.change}` : ''}`;
              return (
                <Card key={chart.key}>
                  <Stack gap="md" accessible accessibilityLabel={spokenCard(`${chart.label}: ${chart.latest}`, count)}>
                    <Stack direction="row" justify="space-between" align="center">
                      <AppText variant="heading">{chart.label}</AppText>
                      <AppText variant="label">{chart.latest}</AppText>
                    </Stack>
                    <AppText variant="caption" tone="muted">{count}</AppText>
                  </Stack>
                  {chart.points && (
                    <LineChart
                      label={`${chart.label} over time`}
                      unit="cm"
                      points={chart.points}
                      axisLabels={chart.axisLabels}
                      height={theme.sizes.weekVolumeChart}
                      readable
                      gridlines
                      yAxis
                      dots="all"
                    />
                  )}
                </Card>
              );
            })
          );
        }}
      </Part>
      <AddMeasurement today={today} draft={draft} onDraft={onDraft} />
    </>
  );
}
