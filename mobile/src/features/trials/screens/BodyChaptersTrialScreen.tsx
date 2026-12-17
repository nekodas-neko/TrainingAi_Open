import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
import {
  CHAPTERS_EMPTY,
  CHAPTERS_KEY,
  CHAPTERS_LOCAL_NOTE,
  CHAPTERS_NOTE,
  CHAPTER_NAME_MAX,
  chapterCards,
  chapterError,
  emptyChapters,
  readChapters,
  saveChapters,
  withChapter,
  withoutChapter,
  type ChaptersState,
} from '../data/body-chapters';
import { recompRowsSpec } from '../data/recomp-lens';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

/**
 * Trial: your own start dates for stretches of time, and the first and last weight, waist and (from a scale) fat-free mass
 * and skeletal muscle reading in each, from the year of body rows the Tape trial reads. The chapters are kept on this phone
 * and survive switching the Trial off. It sets no goal, calls no change good or bad, and changes nothing on the Body screen.
 */
export function BodyChaptersTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('body-chapters', today);
  const state = useTrialResource(recompRowsSpec(today), gate);
  const stored = useTrialStored<ChaptersState>(CHAPTERS_KEY, readChapters, saveChapters, emptyChapters);
  const [date, setDate] = useState(today);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  // `measuredOverview: null` is the server saying its history read failed: shown as a failure, not as no readings.
  const history = state.data?.measuredOverview ?? null;
  const cards = history ? chapterCards(history, stored.value, today) : null;
  const shown = trialView({ gate, hasData: !!history && stored.loaded, loading: state.loading || !stored.loaded, empty: false });
  const add = () => {
    const problem = chapterError(stored.value, date, name, today);
    setError(problem);
    if (problem) return;
    stored.change(withChapter(stored.value, date, name));
    setName('');
  };
  return (
    <PageLayout
      title="Body chapters"
      subtitle="Trial · your own start dates"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Body chapters" busy={state.loading} error={state.data ? state.error : null} onRetry={state.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={state.refreshing} onRefresh={gate === 'on' ? state.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !cards ? (
            <StateCard
              error
              title="Couldn’t load your readings"
              message="Check your connection and try again."
              action="Retry"
              loading={state.refreshing}
              onAction={state.refresh}
            />
          ) : (
            <>
              <Card>
                <AppText variant="heading">Add a chapter</AppText>
                <TextField label="Chapter name" value={name} onChangeText={setName} maxLength={CHAPTER_NAME_MAX} placeholder="Started a new block" />
                <TextField label="Start date (year-month-day)" value={date} onChangeText={setDate} placeholder="2026-11-03" />
                {error ? <AppText tone="muted">{error}</AppText> : null}
                <AppButton title="Add chapter" variant="surface" onPress={add} />
              </Card>
              {cards.length === 0 ? <AppText tone="muted">{CHAPTERS_EMPTY}</AppText> : null}
              {cards.map((card) => (
                <Stack key={card.date} gap="sm">
                  <GroupCard title={card.title} count={card.count} lines={card.lines.map((l) => l.text)} label={card.spoken} />
                  <AppButton
                    title="Remove this start date"
                    accessibilityLabel={`Remove the start date of ${card.title}`}
                    variant="surface"
                    onPress={() => stored.change(withoutChapter(stored.value, card.date))}
                  />
                </Stack>
              ))}
              {stored.saveFailed ? <SaveFailedNote /> : null}
              <AppText variant="caption" tone="muted">{CHAPTERS_NOTE}</AppText>
              <AppText variant="caption" tone="muted">{CHAPTERS_LOCAL_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
