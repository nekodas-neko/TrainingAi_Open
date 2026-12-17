import { useEffect, useState } from 'react';
import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, ConfirmationCard, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { programSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from '../components/InlineRetry';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
import { sentProgramsSpec } from '../data/programs-sent';
import {
  DELETE_RECORD_CONFIRM,
  NOTHING_KEPT_NOTE,
  SENT_LOCAL_NOTE,
  SENT_RECORD_KEY,
  SENT_RECORD_NOTE,
  changeLine,
  compareBodies,
  emptyRecord,
  pruneRecord,
  readRecord,
  saveRecord,
  type SentEntry,
} from '../data/sent-record';
import { NOT_READ_NOTE } from '../data/stored-read';
import { assignBodyFor, ownPrograms } from '../data/trainer-assign';
import { acceptedTraineeIds } from '../data/trainer-notes';
import { assignedToMeSpec, relationshipsSpec, type TrainerRelationshipRow } from '../data/trainer-models';
import { assignedDay, peopleGroups, personName } from '../data/trainer-view';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';
import type { SavedProgram } from '../../workouts/data/models';

/** One person's block: each kept send, what differs in your version now, and whether it is still listed in their account. */
function PersonBlock({
  row,
  entries,
  programs,
  gate,
  timezone,
}: {
  row: TrainerRelationshipRow;
  entries: readonly SentEntry[];
  /** Your own programs as read now; undefined while they have not been read. */
  programs: readonly SavedProgram[] | undefined;
  gate: TrialGate;
  timezone: string | undefined;
}) {
  const { theme } = useTheme();
  const name = personName(row.otherUser);
  const theirs = useTrialResource(sentProgramsSpec(row.traineeId ?? ''), gate);
  const readFailed = theirs.error !== null || theirs.notFound;
  return (
    <Card>
      <AppText variant="heading">{name}</AppText>
      {entries.map((entry, index) => {
        const sentName = entry.body.program.name;
        const day = assignedDay(entry.at, timezone);
        const current = programs?.find((program) => program.id === entry.programId) ?? null;
        const change = !programs
          ? null
          : current
            ? changeLine(compareBodies(entry.body, assignBodyFor(current)))
            : 'That program is not in your programs any more, so there is nothing to compare.';
        const listed = theirs.data && !readFailed ? theirs.data.programs.find((program) => program.name === sentName) : null;
        const listing = !theirs.data || readFailed ? null : listed ? `Still listed in ${name}’s account, switched ${listed.isActive ? 'on' : 'off'}.` : `No longer listed in ${name}’s account.`;
        const lines = [`You sent ${name} ${sentName} on ${formatDateDisplay(day, 'short')}.`, ...(change ? [change] : []), ...(listing ? [listing] : [])];
        return (
          <Stack
            key={`${entry.at}:${index}`}
            gap="xxs"
            accessible
            accessibilityLabel={lines.join(' ')}
            style={{ paddingVertical: theme.spacing.xs }}
          >
            {lines.map((line) => (
              <AppText key={line} variant={line === lines[0] ? 'label' : 'caption'} tone={line === lines[0] ? undefined : 'muted'}>
                {line}
              </AppText>
            ))}
          </Stack>
        );
      })}
      {readFailed ? (
        <InlineRetry message={`Couldn’t check which of these are still in ${name}’s account.`} onRetry={theirs.refresh} what={`${name}’s programs`} />
      ) : !theirs.data ? (
        <Skeleton style={{ height: theme.sizes.touchTarget }} />
      ) : null}
    </Card>
  );
}

/**
 * Trial: the programs you sent each person (the exact body, kept when a send went through) beside your current version of
 * each. It says what you sent, never what they have now. Kept on this phone only; nothing about the trainee is read.
 */
export function WhatISentTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('what-i-sent', today);
  const relationships = useTrialResource(relationshipsSpec, gate);
  const programs = useTrialResource(programSpec, gate);
  const received = useTrialResource(assignedToMeSpec, gate);
  const stored = useTrialStored(SENT_RECORD_KEY, readRecord, saveRecord, emptyRecord);
  const [confirming, setConfirming] = useState(false);
  const userId = relationships.resources?.connection.userId ?? null;
  const trainees = peopleGroups(relationships.data, userId).trainees.filter((row) => !!row.traineeId);
  const listed = !!relationships.data && !!userId;
  const record = stored.value;
  // A person who is no longer accepted loses what was kept for them; only once the list has actually been read.
  useEffect(() => {
    if (!listed || !stored.loaded || gate !== 'on') return;
    const kept = pruneRecord(record, acceptedTraineeIds(trainees));
    if (kept !== record) stored.change(kept);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed, stored.loaded, gate, relationships.data, record]);
  const mine = programs.data ? ownPrograms(programs.data.programs, userId, received.data?.assignments.map((a) => a.programId) ?? []) : undefined;
  const withEntries = trainees.filter((row) => (record[row.traineeId!]?.length ?? 0) > 0);
  const shown = trialView({
    gate,
    hasData: listed && stored.loaded,
    loading: relationships.loading || !stored.loaded || (!userId && !relationships.error),
    empty: withEntries.length === 0,
  });
  const anyKept = Object.keys(record).length > 0;
  const refresh = () => {
    relationships.refresh();
    programs.refresh();
  };
  // What was kept stays when the Trial is off, so "Delete what I kept" is reachable there too.
  const deleteKept = anyKept ? (
    confirming ? (
      <ConfirmationCard
        message={DELETE_RECORD_CONFIRM}
        confirmLabel="Delete what I kept"
        cancelLabel="Keep it"
        danger
        onConfirm={() => {
          stored.change(emptyRecord());
          setConfirming(false);
        }}
        onCancel={() => setConfirming(false)}
      />
    ) : (
      <AppButton title="Delete what I kept" variant="danger" onPress={() => setConfirming(true)} />
    )
  ) : null;
  return (
    <PageLayout
      title="What I sent, and what changed"
      subtitle="Trial · trainer · kept on this phone"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="What I sent, and what changed" busy={relationships.loading} error={relationships.data ? relationships.error : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={relationships.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <>
              <TrialOff />
              {stored.loaded ? deleteKept : null}
            </>
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your trainees"
              message="Check your connection and try again."
              action="Retry"
              loading={relationships.refreshing}
              onAction={relationships.refresh}
            />
          ) : (
            <>
              {shown === 'empty' ? (
                <StateCard title={trainees.length === 0 ? 'No trainees' : 'Nothing kept yet'} message={trainees.length === 0 ? 'You are not training anyone yet, so there are no programs sent.' : NOTHING_KEPT_NOTE} />
              ) : (
                <>
                  {programs.error && !programs.data ? (
                    <InlineRetry message="Your programs could not be loaded, so nothing can be compared yet." onRetry={programs.refresh} what="your programs" />
                  ) : null}
                  {withEntries.map((row) => (
                    <PersonBlock key={row.id} row={row} entries={record[row.traineeId!] ?? []} programs={mine} gate={gate} timezone={timezone ?? undefined} />
                  ))}
                </>
              )}
              {stored.saveFailed ? <SaveFailedNote /> : null}
              {stored.refused ? <AppText tone="danger" variant="caption" accessibilityRole="alert">{NOT_READ_NOTE}</AppText> : null}
              {deleteKept}
              <AppText variant="caption" tone="muted">{SENT_RECORD_NOTE}</AppText>
              <AppText variant="caption" tone="muted">{SENT_LOCAL_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
