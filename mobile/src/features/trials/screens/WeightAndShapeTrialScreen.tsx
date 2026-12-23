import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { SegmentedControl, Stack } from '../../../shared/ui';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { JoinedPage } from '../components/JoinedPage';
import { WeightScale } from '../components/WeightScale';
import { WeightTape, type TapeDraft } from '../components/WeightTape';
import { WeightTrend, type ChapterDraft } from '../components/WeightTrend';
import { CHAPTERS_KEY, emptyChapters, readChapters, saveChapters, type ChaptersState } from '../data/body-chapters';
import { countedDaysSpec } from '../data/reality-check';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialGateWithRetry } from '../data/useTrials';
import { useTrialStored } from '../data/useTrialStored';
import { rhythmLiftsSpec } from '../data/weigh-in-rhythm';
import { yearRowsSpec } from '../data/year-rows';

type Tab = 'trend' | 'tape' | 'scale';
const TABS: { label: string; value: Tab }[] = [
  { label: 'Trend', value: 'trend' },
  { label: 'Tape', value: 'tape' },
  { label: 'The scale', value: 'scale' },
];
const SUBTITLE: Record<Tab, string> = {
  trend: 'Trial · 8 and 12 weeks',
  tape: 'Trial · last 366 days',
  scale: 'Trial · your weigh-ins',
};

/**
 * Trial: weight and shape. Trend is the change and your own named stretches, Tape is the measurements and adding one,
 * and The scale is what moves a single morning's reading. All three share one read of the year of body figures; the
 * lifting sessions and counted days are read only on The scale.
 */
export function WeightAndShapeTrialScreen({ onBack }: { onBack: () => void }) {
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('weight-and-shape', today);
  const [tab, setTab] = useState<Tab>('trend');
  const body = useTrialResource(yearRowsSpec(today), gate);
  const lifts = useTrialResource(rhythmLiftsSpec, tab === 'scale' ? gate : 'loading');
  const counted = useTrialResource(countedDaysSpec(today), tab === 'scale' ? gate : 'loading');
  const stored = useTrialStored<ChaptersState>(CHAPTERS_KEY, readChapters, saveChapters, emptyChapters);
  const [chapter, setChapter] = useState<ChapterDraft>({ name: '', date: today });
  const [measurement, setMeasurement] = useState<TapeDraft>({ measure: 'waistCm', value: '' });
  // `measuredOverview: null` is the server saying its history read failed: a failure, never a year with no readings.
  const rows = body.data?.measuredOverview ?? null;
  return (
    <JoinedPage
      title="Weight and shape"
      subtitle={SUBTITLE[tab]}
      onBack={onBack}
      gate={gate}
      retrySwitch={retry}
      reads={tab === 'scale' ? [body, lifts, counted] : [body]}
    >
      <SegmentedControl label="View" value={tab} onChange={setTab} options={TABS} />
      <Stack key={tab} gap="lg">
        {tab === 'trend' ? (
          <WeightTrend today={today} body={body} rows={rows} stored={stored} draft={chapter} onDraft={setChapter} />
        ) : tab === 'tape' ? (
          <WeightTape today={today} body={body} rows={rows} draft={measurement} onDraft={setMeasurement} />
        ) : (
          <WeightScale today={today} body={body} rows={rows} lifts={lifts} counted={counted} />
        )}
      </Stack>
    </JoinedPage>
  );
}
