import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { EXPERIMENT_DAYS } from '@trainingai/shared/health/behaviour-insights';
import { AppButton, Card, ConfirmationCard, SegmentedControl, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { JoinedPage } from '../components/JoinedPage';
import { MorningHabits } from '../components/MorningHabits';
import { MorningTags, emptyTyped, type NotesTyped } from '../components/MorningTags';
import { MorningTest, type TestChoice } from '../components/MorningTest';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { behaviourDaysSpec, type MetricKey } from '../data/behaviour-trial';
import { DELETE_NOTES_CONFIRM, NOTES_KEY, emptyNotes, notesCountLine, readNotes, saveNotes, type NotesState } from '../data/day-notes';
import { liftingReadSpec } from '../data/shared-reads';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialGateWithRetry } from '../data/useTrials';
import { useTrialStored } from '../data/useTrialStored';
import { WEEK_NIGHTS_QUERY } from '../data/weekday-weekend';
import { yearRowsSpec } from '../data/year-rows';

type Tab = 'habits' | 'test' | 'tags';
const TABS: { label: string; value: Tab }[] = [
  { label: 'Habits', value: 'habits' },
  { label: 'A test', value: 'test' },
  { label: 'Tags', value: 'tags' },
];
const SUBTITLE: Record<Tab, string> = {
  habits: 'Trial · last 90 days',
  test: `Trial · ${EXPERIMENT_DAYS} days`,
  tags: 'Trial · kept on this phone',
};

/**
 * Trial: what goes with a better or worse morning. Habits compares days with more and less of something, A test
 * runs one change for 14 days, and Tags sets your own notes beside what followed. The notes and the experiment
 * stay on this phone under their own keys. Only the open tab reads, and each comparison says how few days are too few.
 */
export function MorningsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('mornings', today);
  const [tab, setTab] = useState<Tab>('habits');
  const body = useTrialResource(yearRowsSpec(today), tab !== 'tags' ? gate : 'loading');
  const days = useTrialResource(behaviourDaysSpec, tab !== 'tags' ? gate : 'loading');
  const lifts = useTrialResource(liftingReadSpec, tab === 'tags' ? gate : 'loading');
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, tab === 'tags' ? gate : 'loading');
  const stored = useTrialStored<NotesState>(NOTES_KEY, readNotes, saveNotes, emptyNotes);
  const [metric, setMetric] = useState<MetricKey>('rhr');
  const [choice, setChoice] = useState<TestChoice>({ behaviour: 'steps', metric: 'rhr' });
  const [typed, setTyped] = useState<NotesTyped>(() => emptyTyped(today));
  const [confirming, setConfirming] = useState(false);

  const notes = stored.value;
  const kept = stored.loaded ? Object.keys(notes.days).length + Object.keys(notes.sessions).length + notes.tags.length : 0;
  // The notes stay when the Trial is off, so "Delete my notes" is reachable there too.
  const deleteNotes =
    kept === 0 ? null : confirming ? (
      <ConfirmationCard
        title={DELETE_NOTES_CONFIRM.title}
        message={`${DELETE_NOTES_CONFIRM.message} ${notesCountLine(notes)}`}
        confirmLabel={DELETE_NOTES_CONFIRM.confirm}
        cancelLabel={DELETE_NOTES_CONFIRM.cancel}
        danger
        onConfirm={() => {
          stored.change(emptyNotes());
          setTyped(emptyTyped(today));
          setConfirming(false);
        }}
        onCancel={() => setConfirming(false)}
      />
    ) : (
      <AppButton title="Delete my notes" variant="danger" onPress={() => setConfirming(true)} />
    );

  return (
    <JoinedPage
      title="What affects my mornings"
      subtitle={SUBTITLE[tab]}
      onBack={onBack}
      gate={gate}
      retrySwitch={retry}
      reads={tab === 'tags' ? [lifts, sleep] : [body, days]}
      offExtra={deleteNotes}
    >
      <SegmentedControl label="View" value={tab} onChange={setTab} options={TABS} />
      <Stack key={tab} gap="lg">
        {tab === 'habits' ? (
          <MorningHabits today={today} body={body} days={days} metric={metric} onMetric={setMetric} />
        ) : tab === 'test' ? (
          <MorningTest today={today} body={body} days={days} choice={choice} onChoice={setChoice} />
        ) : stored.failed ? (
          <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
        ) : !stored.loaded ? (
          <Card>
            <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
          </Card>
        ) : (
          <>
            <MorningTags today={today} stored={stored} lifts={lifts} sleep={sleep} typed={typed} onTyped={setTyped} />
            {deleteNotes}
          </>
        )}
      </Stack>
    </JoinedPage>
  );
}
