import { useMemo, useRef, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, SwitchRow, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { programSpec, type SavedProgram } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';
import { SEND_MAX_PEOPLE, locksPerson, sendToSeveral, type SendResult } from '../data/send-several';
import { TrainerActions } from '../data/trainer-actions';
import { NOT_SENT, assignable, ownPrograms, reviewLines, sessionLines } from '../data/trainer-assign';
import { assignedToMeSpec, relationshipsSpec, type TrainerRelationshipRow } from '../data/trainer-models';
import { peopleGroups, personName } from '../data/trainer-view';
import { trialView } from '../data/trial-state';
import { useSentRecorder } from '../data/useSentRecorder';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { ReadFailedCard } from '../components/ReadFailedCard';

const SEVERAL_NOTE =
  'Each person gets exactly what a single send gives, and is not told who else got it. One at a time, in the order shown. A person who refuses never stops the others. A send that gets no answer is not repeated: check with them before sending it again.';

/**
 * Trial: send one of your programs to several people you train. Pick it, read what is sent, tick people, send. Each
 * goes through the same write a single send uses, one at a time, and each person's result is shown on its own.
 */
export function SendToSeveralTrialScreen({
  onBack,
  openPrograms,
}: {
  onBack: () => void;
  /** Opens the app's own Programs screen. */
  openPrograms: () => void;
}) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('send-to-several', todayInTz(timezone));
  const relationships = useTrialResource(relationshipsSpec, gate);
  const programs = useTrialResource(programSpec, gate);
  const received = useTrialResource(assignedToMeSpec, gate);
  const record = useSentRecorder();
  const resources = relationships.resources;
  const actions = useMemo(() => (resources ? new TrainerActions(resources) : null), [resources]);
  const userId = resources?.connection.userId ?? null;
  const trainees = peopleGroups(relationships.data, userId).trainees.filter((row) => !!row.traineeId);
  // The list as it stands now, for the person-by-person check made just before each send.
  const latest = useRef(trainees);
  latest.current = trainees;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  // Results per program (and name), kept for the life of the screen: going Back and picking another program never forgets that a send to someone got no answer.
  const [results, setResults] = useState<Record<string, Record<string, SendResult>>>({});
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const mine = ownPrograms(programs.data?.programs, userId, received.data?.assignments.map((a) => a.programId) ?? []);
  const chosen: SavedProgram | null = mine.find((program) => program.id === chosenId) ?? null;
  const ready = chosen ? assignable(chosen) : null;
  const body = ready?.ok ? ready.body : null;
  // Results belong to this program under this name: another program, or a rename, has its own.
  const resultKey = body ? `${chosen?.id}\u0000${body.program.name}` : '';
  const byId = (resultKey && results[resultKey]) || {};
  const shown = trialView({ gate, hasData: !!relationships.data && !!userId, loading: relationships.loading || (!userId && !relationships.error), empty: trainees.length === 0 });
  const pick = trainees.filter((row) => ticked.includes(row.traineeId!) && !locksPerson(byId[row.traineeId!]));
  const tooMany = pick.length > SEND_MAX_PEOPLE;
  const refresh = () => {
    relationships.refresh();
    programs.refresh();
  };
  const send = async () => {
    if (!actions || !body || !chosen || busy.current || pick.length === 0 || tooMany) return;
    busy.current = true;
    setSending(true);
    const key = resultKey;
    const programId = chosen.id;
    try {
      await sendToSeveral({
        actions,
        recipients: pick,
        body,
        prior: byId,
        current: (id) => latest.current.find((row) => row.traineeId === id) ?? null,
        onResult: (id, result) => {
          setResults((now) => ({ ...now, [key]: { ...(now[key] ?? {}), [id]: result } }));
          // A person who has an answer is no longer ticked; one that was refused outright can be ticked again.
          if (result.outcome !== 'refused') setTicked((now) => now.filter((other) => other !== id));
        },
        onSent: (row: TrainerRelationshipRow) => record(row, body, programId!),
      });
    } finally {
      busy.current = false;
      setSending(false);
    }
  };
  const toggle = (id: string, on: boolean) => setTicked((now) => (on ? (now.includes(id) ? now : [...now, id]) : now.filter((other) => other !== id)));
  return (
    <PageLayout
      title="Send one program to several"
      subtitle="Trial · trainer"
      onBack={chosen && !sending ? () => setChosenId(null) : onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Send one program to several" busy={relationships.loading} error={relationships.data ? relationships.error : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={relationships.refreshing} onRefresh={gate === 'on' && !sending ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <ReadFailedCard
              title="Couldn’t load your trainees"
              loading={relationships.refreshing}
              onRetry={relationships.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No trainees" message="You are not training anyone yet, so there is nobody to send a program to." />
          ) : !chosen ? (
            <>
              <Card>
                <AppText variant="heading">Pick a program</AppText>
                <AppText tone="muted">One of your own programs. You read what is sent before anything goes.</AppText>
              </Card>
              {programs.loading && mine.length === 0 ? (
                <Card>
                  <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
                </Card>
              ) : null}
              {programs.error && !programs.data ? (
                <InlineRetry message="Your programs could not be loaded, so none can be picked yet." onRetry={programs.refresh} what="your programs" />
              ) : null}
              {!programs.loading && !programs.error && mine.length === 0 ? (
                <>
                  <AppText tone="muted">You have no programs yet. Create one in Programs, then come back.</AppText>
                  <AppButton title="Open Programs" variant="surface" onPress={openPrograms} />
                </>
              ) : null}
              {mine.map((program) => {
                const check = assignable(program);
                return (
                  <Card key={program.id}>
                    <AppText variant="heading">{program.name}</AppText>
                    <AppText variant="caption" tone="muted">
                      {plural(program.sessions.length, 'session', 'sessions')}
                      {check.ok ? '' : ` · ${check.reason}`}
                    </AppText>
                    <AppButton
                      title={`Choose ${program.name}`}
                      variant="surface"
                      disabled={!check.ok}
                      onPress={() => {
                        setChosenId(program.id);
                        setTicked([]);
                      }}
                    />
                  </Card>
                );
              })}
            </>
          ) : !body ? (
            <Card>
              <AppText variant="heading">{chosen.name}</AppText>
              <AppText tone="muted">{ready && !ready.ok ? ready.reason : 'It can’t be sent as it is built.'}</AppText>
              <AppButton title="Back" accessibilityLabel="Back to your programs" variant="surface" onPress={() => setChosenId(null)} />
            </Card>
          ) : (
            <>
              <Card>
                <AppText variant="eyebrow" tone="muted">
                  Review
                </AppText>
                <AppText variant="heading">{body.program.name}</AppText>
                <AppText tone="muted">Going to each person you tick below</AppText>
                {reviewLines(body, 'each person').map((line) => (
                  <AppText key={line}>{line}</AppText>
                ))}
              </Card>
              <Card>
                {sessionLines(body).map((session, index) => (
                  <Stack key={`${index}:${session.name}`} gap="xxs" style={{ paddingVertical: theme.spacing.xs }}>
                    <AppText variant="label">{session.name}</AppText>
                    <AppText variant="caption" tone="muted" numberOfLines={3}>
                      {session.exercises}
                    </AppText>
                  </Stack>
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {NOT_SENT}
              </AppText>
              <Card>
                <AppText variant="heading">Who to send it to</AppText>
                {trainees.map((row) => {
                  const id = row.traineeId!;
                  const name = personName(row.otherUser);
                  const result = byId[id];
                  return (
                    <Stack key={row.id} gap="xxs" style={{ paddingVertical: theme.spacing.xs }}>
                      <SwitchRow label={name} value={ticked.includes(id)} disabled={sending || locksPerson(result)} onValueChange={(on) => toggle(id, on)} />
                      {result ? (
                        <Stack accessible accessibilityLabel={`${name}. ${result.text}`}>
                          <AppText variant="caption" tone={result.outcome === 'sent' ? undefined : 'muted'} accessibilityRole={result.outcome === 'no-answer' ? 'alert' : undefined}>
                            {result.text}
                          </AppText>
                        </Stack>
                      ) : null}
                    </Stack>
                  );
                })}
              </Card>
              {tooMany ? <AppText tone="muted">{`Tick up to ${SEND_MAX_PEOPLE} people at a time.`}</AppText> : null}
              <AppButton
                title={pick.length === 0 ? 'Send' : `Send to ${plural(pick.length, 'person', 'people')}`}
                busy={sending}
                disabled={!actions || pick.length === 0 || tooMany}
                onPress={() => void send()}
              />
              <AppButton title="Back" accessibilityLabel="Back to your programs" variant="surface" disabled={sending} onPress={() => setChosenId(null)} />
              <AppText variant="caption" tone="muted">
                {SEVERAL_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
