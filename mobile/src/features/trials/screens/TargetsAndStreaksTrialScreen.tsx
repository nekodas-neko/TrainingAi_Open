import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppButton, AppText, Badge, Card, ProgressBar, Stack, TextField, ExpanderRow } from '../../../shared/ui';
import { activityHistorySpec, goalsSpec, sleepSpec } from '../../health/data/models';
import { weeklySpec } from '../../nutrition/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from '../components/InlineRetry';
import { JoinedPage } from '../components/JoinedPage';
import { Part, type PartRead } from '../components/Part';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { WeeklyReminderCard } from '../components/WeeklyReminderCard';
import { stillReading } from '../data/read-finished';
import { mileageRunsSpec } from '../data/run-mileage';
import { countedReadSpec, liftingReadSpec } from '../data/shared-reads';
import { spokenCard } from '../data/spoken';
import { STREAKS_SAYS, nutritionTargetsSpec, streakChips, type StreakRead } from '../data/streaks-trial';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialGateWithRetry, useTrials } from '../data/useTrials';
import { useTrialStored } from '../data/useTrialStored';
import {
  TARGET_KEYS,
  TARGET_LABEL,
  WEEKLY_LOCAL_NOTE,
  WEEKLY_TARGETS_KEY,
  WEEKLY_TARGETS_NOTE,
  daysLeftText,
  emptyWeeklyTargets,
  readWeeklyTargets,
  saveWeeklyTargets,
  targetFromInput,
  targetRow,
  weekProgress,
  type TargetKey,
  type WeeklyTargets,
} from '../data/weekly-targets';
import { yearRowsSpec } from '../data/year-rows';

const UNIT_HINT: Record<TargetKey, string> = {
  sessions: 'whole number, 1 to 14',
  runKm: 'kilometres, above 0 and up to 500',
  completeDays: 'whole number, 1 to 7',
};
const tabular = { fontVariant: ['tabular-nums' as const] };

/** The field that sets or clears one weekly target. */
function TargetEditor({ keyName, hasTarget, onSet, onClear }: { keyName: TargetKey; hasTarget: boolean; onSet: (value: number) => void; onClear: () => void }) {
  const [draft, setDraft] = useState('');
  const typed = targetFromInput(keyName, draft);
  return (
    <Stack gap="xs">
      <TextField
        label={`${TARGET_LABEL[keyName]} target`}
        value={draft}
        onChangeText={setDraft}
        keyboardType={keyName === 'runKm' ? 'decimal-pad' : 'number-pad'}
        placeholder={UNIT_HINT[keyName]}
      />
      {draft.trim() !== '' && typed === null ? <AppText tone="muted">{`Enter a ${UNIT_HINT[keyName]}.`}</AppText> : null}
      <AppButton
        title={`Set ${TARGET_LABEL[keyName].toLowerCase()} target`}
        variant="surface"
        disabled={typed === null}
        onPress={() => {
          if (typed === null) return;
          onSet(typed);
          setDraft('');
        }}
      />
      {hasTarget ? <AppButton title={`Clear ${TARGET_LABEL[keyName].toLowerCase()} target`} variant="surface" onPress={onClear} /> : null}
    </Stack>
  );
}

/**
 * Trial: this week against the targets you set here, then your streaks against the protein target, 7 hours of sleep
 * and the steps goal, one row each. The typed targets and the reminder stay on this phone under their own keys. Each
 * figure comes from its own read, so one that fails hides only what needs it. Nothing is sent.
 */
export function TargetsAndStreaksTrialScreen({ onBack }: { onBack: () => void }) {
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('targets-and-streaks', today);
  const { state: trials, change } = useTrials();
  const lifts = useTrialResource(liftingReadSpec, gate);
  const runs = useTrialResource(mileageRunsSpec, gate);
  const counted = useTrialResource(countedReadSpec(today), gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource(sleepSpec(today), gate);
  const targets = useTrialResource(nutritionTargetsSpec, gate);
  const goals = useTrialResource(goalsSpec, gate);
  const food = useTrialResource(weeklySpec, gate);
  const activity = useTrialResource(activityHistorySpec, gate);
  const stored = useTrialStored<WeeklyTargets>(WEEKLY_TARGETS_KEY, readWeeklyTargets, saveWeeklyTargets, emptyWeeklyTargets);
  const [editing, setEditing] = useState(false);
  const set = (key: TargetKey, value: number | null) => stored.change({ ...stored.value, [key]: value });

  // `measuredOverview: null` is the server saying its history read failed: a failure, never an empty history.
  const rows = body.data?.measuredOverview ?? null;
  const streakReads = { rows: body, sleep, targets, goals, food, activity } as const;
  const streakList = Object.values(streakReads) as PartRead[];
  const streaksWaiting = streakList.some(stillReading);
  const failed = (Object.keys(streakReads) as StreakRead[]).filter((name) => (name === 'rows' ? !rows : !streakReads[name].data));
  const weekly: Record<TargetKey, PartRead> = { sessions: lifts, runKm: runs, completeDays: counted };
  const progress = weekProgress(stored.value, today, lifts.data?.sessions ?? [], runs.data?.activityLogs ?? [], counted.data ?? []);
  const weekFailed = TARGET_KEYS.filter((key) => !weekly[key].data && !stillReading(weekly[key]));

  const weekRow = (key: TargetKey) => {
    const read = weekly[key];
    if (!read.data || !stored.loaded) {
      const text = !read.data && !stillReading(read) ? 'Couldn’t read this week’s figure.' : 'Reading…';
      return (
        <Stack key={key} gap="xs" accessible accessibilityLabel={`${TARGET_LABEL[key]}: ${text}`}>
          <AppText variant="label">{TARGET_LABEL[key]}</AppText>
          <AppText tone="muted">{text}</AppText>
        </Stack>
      );
    }
    const row = targetRow(key, progress[key], progress.daysLeft);
    return (
      <Stack key={key} gap="xs" accessible accessibilityLabel={row.label}>
        <AppText variant="label">{row.title}</AppText>
        <AppText style={tabular}>{row.text}</AppText>
        <ProgressBar value={row.fraction} />
        <AppText variant="caption" tone="muted" style={tabular}>{row.last}</AppText>
      </Stack>
    );
  };

  const streakRows = () => {
    const result = streakChips({
      rows: rows ?? [],
      failed,
      foodDays: food.data ?? [],
      activities: activity.data?.activityLogs ?? [],
      nights: sleep.data ?? [],
      proteinTargetG: targets.data?.proteinG,
      stepsGoal: goals.data?.stepsGoal,
      stepsGoalType: goals.data?.stepsGoalType as string | null | undefined,
      today,
    });
    return (
      <>
        {result.chips.map((chip) => {
          const days = plural(chip.current, 'day', 'days');
          const rule = `Best: ${plural(chip.best, 'day', 'days')}. Hit on ${chip.hitDays} of the last ${chip.windowDays} days. A missed day inside the allowance still counts toward the streak. ${chip.rule}`;
          return (
            <Card key={`streak:${chip.key}`} accessible accessibilityLabel={spokenCard(`${chip.label}${chip.state === 'paused' ? ', paused' : ''}`, days, chip.status, rule)}>
              <Stack direction="row" align="center" justify="space-between" gap="sm">
                <AppText variant="heading" style={{ flexShrink: 1 }}>{chip.label}</AppText>
                <AppText variant="heading" style={tabular}>{days}</AppText>
              </Stack>
              {chip.state === 'paused' ? <Badge label="Paused" /> : null}
              <AppText variant="label" tone={chip.state === 'reset' || chip.state === 'none' ? 'muted' : undefined}>{chip.status}</AppText>
              <AppText variant="caption" tone="muted">{rule}</AppText>
            </Card>
          );
        })}
        {result.missing.map((entry) => (
          <Card key={`streak:${entry.key}`} accessible accessibilityLabel={spokenCard(entry.label, entry.reason)}>
            <AppText variant="heading">{entry.label}</AppText>
            <AppText variant="caption" tone="muted">{entry.reason}</AppText>
          </Card>
        ))}
        {failed.length > 0 ? (
          <InlineRetry failure={failed.map((name) => streakReads[name].error)}
            message="Some of what streaks need could not be read."
            what="streaks"
            onRetry={() => failed.forEach((name) => streakReads[name].refresh())}
          />
        ) : null}
      </>
    );
  };

  return (
    <JoinedPage
      title="Weekly targets and streaks"
      subtitle="Trial · this week"
      onBack={onBack}
      gate={gate}
      retrySwitch={retry}
      reads={[lifts, runs, counted, ...streakList]}
    >
      {stored.failed ? (
        <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
      ) : (
        <Card>
          <AppText variant="heading">This week</AppText>
          <AppText variant="caption" tone="muted">{daysLeftText(progress.daysLeft)}</AppText>
          <Stack gap="md">{TARGET_KEYS.map(weekRow)}</Stack>
          {weekFailed.length > 0 ? (
            <InlineRetry failure={weekFailed.map((key) => weekly[key].error)} message="Some of this week could not be read." what="this week" onRetry={() => weekFailed.forEach((key) => weekly[key].refresh())} />
          ) : null}
          <ExpanderRow
            title="Change targets"
            disabled={!stored.loaded}
            expanded={editing}
            onPress={() => setEditing(!editing)}
          />
          {editing && stored.loaded ? (
            <Stack gap="md">
              {TARGET_KEYS.map((key) => (
                <TargetEditor key={key} keyName={key} hasTarget={stored.value[key] !== null} onSet={(value) => set(key, value)} onClear={() => set(key, null)} />
              ))}
            </Stack>
          ) : null}
        </Card>
      )}
      {stored.saveFailed ? <SaveFailedNote /> : null}
      <Part reads={streakList} ready={!streaksWaiting} title="Couldn’t load your streaks">
        {streakRows}
      </Part>
      <WeeklyReminderCard
        timezone={timezone}
        gate={gate}
        quiet={trials?.['targets-and-streaks'].quiet}
        onResume={() => change('targets-and-streaks', { quiet: undefined })}
      />
      <AppText variant="caption" tone="muted">{STREAKS_SAYS}</AppText>
      <AppText variant="caption" tone="muted">{WEEKLY_TARGETS_NOTE}</AppText>
      <AppText variant="caption" tone="muted">{WEEKLY_LOCAL_NOTE}</AppText>
    </JoinedPage>
  );
}
