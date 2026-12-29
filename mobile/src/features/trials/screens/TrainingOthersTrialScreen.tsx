import { useEffect, useMemo, useRef, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, ConfirmationCard, Notice, Pressable, Skeleton, Stack, StateCard } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { programSpec, type SavedProgram } from '../../workouts/data/models';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { FigureRow } from '../components/FigureRow';
import { InlineRetry } from '../components/InlineRetry';
import { JoinedPage } from '../components/JoinedPage';
import { Part } from '../components/Part';
import { PersonNoteCard } from '../components/PersonNoteCard';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { ReviewAndSend } from '../components/SendProgram';
import { PickProgram } from '../../programs/send/SendParts';
import { friendProgramsSpec, receivedProgramIds } from '../../social/data/program-links';
import { whyNotSendable } from '../../social/data/ProgramLinkActions';
import { SentSinceCard } from '../components/SentSinceCard';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TraineeReader, type TraineeAnswer, type TraineeReport } from '../components/TraineeReader';
import { TrainerPeople } from '../components/TrainerPeople';
import { TrainerReceived } from '../components/TrainerReceived';
import { SENT_NOTE, askableTrainees, sentBlock, unreadableTraineesLine } from '../data/programs-sent';
import { locksPerson, sendToSeveral, type SendResult } from '../data/send-several';
import { DELETE_RECORD_CONFIRM, SENT_RECORD_KEY, emptyRecord, readRecord, saveRecord } from '../data/sent-record';
import { NOT_READ_NOTE } from '../data/stored-read';
import { NO_PIPELINE_LINE, PIPELINE_NOTE, pipelineRow, trainerRows, waitingRequests } from '../data/trainee-pipeline';
import { TrainerActions, refreshProgramViews } from '../data/trainer-actions';
import { assignable, ownPrograms } from '../../programs/send/assign-program';
import { assignedToMeSpec, relationshipsSpec, type TrainerRelationshipRow } from '../data/trainer-models';
import { DELETE_NOTES_CONFIRM, TRAINER_NOTES_KEY, emptyNotes, readNotes, saveNotes, withPersonNote, type NotesState, type PersonNote } from '../data/trainer-notes';
import { onRelationshipEnded, queueStoreWork, unlessTaken } from '../data/trainer-stores';
import { peopleGroups, personName } from '../data/trainer-view';
import { askedRow, traineeListRow } from '../data/training-others';
import { useSentRecorder } from '../data/useSentRecorder';
import { useTrialGateWithRetry } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

export const TRAINING_OTHERS_NAME = 'Training others';

const cleanName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const sameName = (a: string, b: string) => cleanName(a) === cleanName(b);

const without = <T,>(record: Record<string, T>, key: string) => {
  const { [key]: _gone, ...rest } = record;
  return rest;
};

/** What was read about each person's programs, and one call that reads them all again. */
function useTraineeReads() {
  const [answers, setAnswers] = useState<Record<string, TraineeAnswer>>({});
  const refreshers = useRef(new Map<string, () => void>());
  const [report] = useState<TraineeReport>(() => (id: string, answer: TraineeAnswer | null, refresh: (() => void) | null) => {
    if (refresh) refreshers.current.set(id, refresh);
    else refreshers.current.delete(id);
    setAnswers((held) => {
      if (!answer) return id in held ? without(held, id) : held;
      const was = held[id];
      // The same answer again changes nothing, or reporting it would draw the screen for ever.
      const same = was && was.read === answer.read && was.programs === answer.programs && was.failure === answer.failure && was.refreshing === answer.refreshing;
      return same ? held : { ...held, [id]: answer };
    });
  });
  return {
    answers,
    report,
    refreshAll: () => {
      for (const again of refreshers.current.values()) again();
    },
    refreshOne: (id: string) => refreshers.current.get(id)?.(),
  };
}

/** Deleting something you typed or kept, asked twice. */
function DeleteKept({ label, message, keep, onDelete }: { label: string; message: string; keep: string; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return confirming ? (
    <ConfirmationCard
      message={message}
      confirmLabel={label}
      cancelLabel={keep}
      danger
      onConfirm={() => {
        onDelete();
        setConfirming(false);
      }}
      onCancel={() => setConfirming(false)}
    />
  ) : (
    <AppButton title={label} variant="danger" onPress={() => setConfirming(true)} />
  );
}

/**
 * Training others (#2300, joined #4612): everyone you train in one list with where their program stands; a person opens
 * to their programs, your note and what changed since you sent it; a program goes to one or several of them after you
 * have read what it will change or drop; and who trains you. Every request goes through the account's own connection
 * and only while the Trial is on. Nothing about how anyone trains is read.
 *
 * Everything typed, ticked, sent and answered is held here, so closing a person or the send and opening it again loses
 * nothing and sends nothing twice.
 */
export function TrainingOthersTrialScreen({
  onBack,
  openPrograms,
}: {
  onBack: () => void;
  /** Opens the app's own Programs screen. */
  openPrograms: () => void;
}) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const zone = timezone ?? undefined;
  const today = todayInTz(timezone);
  const { gate, retry: retrySwitch } = useTrialGateWithRetry('people-training', today);
  const relationships = useTrialResource(relationshipsSpec, gate);
  const programs = useTrialResource(programSpec, gate);
  const received = useTrialResource(assignedToMeSpec, gate);
  // Programs a friend sent sit in this account too, and are no more yours to send than a trainer's (#4877).
  const fromFriends = useTrialResource(friendProgramsSpec, gate);
  const recordSent = useSentRecorder();
  const resources = relationships.resources;
  const actions = useMemo(() => (resources ? new TrainerActions(resources) : null), [resources]);
  const userId = resources?.connection.userId ?? null;
  const on = gate === 'on';
  // An assign arrives as a row in this account's own program list from another account, so the phone's
  // saved list is out of date by then: opening this screen reads the list again, and so does a pull.
  useEffect(() => {
    if (on && resources) {
      void refreshProgramViews(resources);
      void resources.load(friendProgramsSpec, true);
    }
  }, [on, resources]);

  const listed = !!relationships.data && !!userId;
  const groups = peopleGroups(relationships.data, userId);
  const people = trainerRows(relationships.data?.asTrainer, userId);
  const accepted = people.filter((row) => row.status === 'accepted' && !!row.traineeId);
  const askable = askableTrainees(accepted);
  const askableIds = new Set(askable.map((row) => row.id));
  const trainees = useTraineeReads();
  const mine =
    programs.data && received.data && fromFriends.data
      ? ownPrograms(programs.data.programs, userId, [...received.data.assignments.map((a) => a.programId), ...receivedProgramIds(fromFriends.data)])
      : null;
  const askedLines = new Map(waitingRequests(relationships.data?.asTrainee, userId, zone, today).map((row) => [row.key, row.line]));

  // Who is open, the request being typed and what is being ended.
  const [openId, setOpenId] = useState<string | null>(null);
  const open = people.find((row) => row.id === openId) ?? null;
  const [typed, setTyped] = useState('');
  const [ending, setEnding] = useState<TrainerRelationshipRow | null>(null);
  const action = useWorkoutAction();
  const switching = useWorkoutAction();

  // Your notes and the programs you sent, kept on this phone.
  const notes = useTrialStored(TRAINER_NOTES_KEY, readNotes, saveNotes, emptyNotes, queueStoreWork);
  const record = useTrialStored(SENT_RECORD_KEY, readRecord, saveRecord, emptyRecord, queueStoreWork);
  const [drafts, setDrafts] = useState<Record<string, PersonNote>>({});
  // A relationship ended from this phone takes its note with it, and what was being typed about them.
  useEffect(() => onRelationshipEnded((id) => setDrafts((held) => without(held, id))), []);
  const saveNote = (id: string, next: PersonNote) => {
    setDrafts((held) => ({ ...held, [id]: next }));
    notes.change(unlessTaken(id, (now: NotesState) => withPersonNote(now, id, next)), () =>
      // Typing that began after this save is kept.
      setDrafts((held) => (held[id] === next ? without(held, id) : held)),
    );
  };

  // The send: which program, who is ticked, what each person answered.
  const [sendOpen, setSendOpen] = useState(false);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  // By program and name, for as long as the screen lives: picking another never forgets that a send got no answer.
  const [results, setResults] = useState<Record<string, Record<string, SendResult>>>({});
  const [sending, setSending] = useState(false);
  const [notSent, setNotSent] = useState<string | null>(null);
  const busy = useRef(false);
  // The list as it stands now, for the person-by-person check made just before each send.
  const latest = useRef(accepted);
  latest.current = accepted;
  const chosen: SavedProgram | null = mine?.find((program) => program.id === chosenId) ?? null;
  const ready = chosen ? assignable(chosen) : null;
  const body = ready?.ok ? ready.body : null;
  const resultKey = body ? `${chosen?.id}\u0000${body.program.name}` : '';
  const byId = (resultKey && results[resultKey]) || {};
  const send = async (recipients: readonly TrainerRelationshipRow[]) => {
    if (!actions || !body || !chosen || busy.current || recipients.length === 0) return;
    busy.current = true;
    setSending(true);
    setNotSent(null);
    const key = resultKey;
    const programId = chosen.id!;
    try {
      // A friend may have sent this very program since the list was read (#4877).
      const problem = resources ? await whyNotSendable(resources, programId) : null;
      if (problem) {
        setNotSent(problem);
        return;
      }
      await sendToSeveral({
        actions,
        recipients,
        body,
        prior: byId,
        current: (id) => latest.current.find((row) => row.traineeId === id) ?? null,
        onResult: (id, result) => {
          setResults((now) => ({ ...now, [key]: { ...(now[key] ?? {}), [id]: result } }));
          // Another program chosen meanwhile has its own ticks, which this send does not touch.
          if (tickedFor.current === programId) setTicked((now) => now.filter((other) => other !== id));
          // It went through, or may have: what they have is read again.
          if (result.outcome === 'sent' || result.outcome === 'no-answer') trainees.refreshOne(id);
        },
        onSent: (row: TrainerRelationshipRow) => recordSent(row, body, programId),
      });
    } finally {
      busy.current = false;
      setSending(false);
    }
  };
  // A tick that came from a person's own "Send … a program" button: it goes when that send is left (#5083).
  const fromButton = useRef<string | null>(null);
  const [nothingToSend, setNothingToSend] = useState<string | null>(null);
  const tick = (id: string, ticking: boolean) => {
    if (id === fromButton.current) fromButton.current = null;
    setTicked((now) => (ticking ? (now.includes(id) ? now : [...now, id]) : now.filter((other) => other !== id)));
  };
  // Ticks belong to the program they were made on, a running send's too: it was given its people when it began.
  const tickedFor = useRef<string | null>(null);
  const pickProgram = (id: string) => {
    if (tickedFor.current && tickedFor.current !== id) setTicked([]);
    tickedFor.current = id;
    setNothingToSend(null);
    setNotSent(null);
    setChosenId(id);
  };
  /** Whether they already have this program: one of that name is in their account, or this screen sent it. */
  const theyHave = (traineeId: string, program: SavedProgram) =>
    (trainees.answers[traineeId]?.programs ?? []).some((sent) => sameName(sent.name, program.name)) ||
    locksPerson(results[`${program.id}\u0000${program.name}`]?.[traineeId]);
  const startSend = (traineeId?: string | null) => {
    setNothingToSend(null);
    // A send asked for from one person is for that person alone, whatever was ticked before.
    if (traineeId && !busy.current) {
      const lacking = (mine ?? []).filter((program) => !theyHave(traineeId, program));
      if (mine?.length && lacking.length === 0) {
        const row = accepted.find((entry) => entry.traineeId === traineeId);
        setNothingToSend(`${row ? personName(row.otherUser) : 'This person'} already has all your programs.`);
        setTicked([]);
        setChosenId(null);
        tickedFor.current = null;
        fromButton.current = null;
      } else {
        // Opened on one they do not have, when a program was already chosen and they have that one.
        const next = chosen && theyHave(traineeId, chosen) ? ((lacking.find((program) => assignable(program).ok) ?? lacking[0])?.id ?? null) : chosenId;
        setChosenId(next);
        tickedFor.current = next;
        setTicked([traineeId]);
        fromButton.current = traineeId;
      }
    }
    setSendOpen(true);
  };
  const leaveSend = () => {
    setSendOpen(false);
    setNothingToSend(null);
    const own = fromButton.current;
    fromButton.current = null;
    if (own) setTicked((now) => now.filter((id) => id !== own));
  };

  const anyRefreshing = Object.values(trainees.answers).some((answer) => answer.refreshing);
  const reads = [
    relationships,
    {
      data: programs.data,
      error: programs.error,
      loading: programs.loading,
      refreshing: programs.refreshing || received.refreshing || fromFriends.refreshing,
      refresh: () => {
        fromFriends.refresh();
        if (resources) void refreshProgramViews(resources);
      },
    },
    { data: true, refreshing: anyRefreshing, refresh: trainees.refreshAll },
  ];

  const answerFor = (row: TrainerRelationshipRow): TraineeAnswer | null =>
    row.status !== 'accepted'
      ? null
      : !askableIds.has(row.id)
        ? { read: 'unaskable', programs: null, refreshing: false }
        : (trainees.answers[row.traineeId!] ?? { read: 'reading', programs: null, refreshing: false });

  const noteStore = notes.failed ? (
    <StoredFailedCard what="your notes" onRetry={notes.retry} onStartAgain={notes.startAgain} />
  ) : null;
  const recordStore = record.failed ? <StoredFailedCard what="what you sent" onRetry={record.retry} onStartAgain={record.startAgain} /> : null;
  const deletes = (
    <>
      {notes.loaded && Object.keys(notes.value).length > 0 ? (
        <DeleteKept
          label="Delete my notes"
          message={DELETE_NOTES_CONFIRM}
          keep="Keep them"
          onDelete={() => {
            setDrafts({});
            notes.change(emptyNotes());
          }}
        />
      ) : null}
      {record.loaded && Object.keys(record.value).length > 0 ? (
        <DeleteKept label="Delete what I kept" message={DELETE_RECORD_CONFIRM} keep="Keep it" onDelete={() => record.change(emptyRecord())} />
      ) : null}
    </>
  );

  const person = () => {
    if (!open) return null;
    const answer = answerFor(open);
    const shown = pipelineRow(askedRow(open), answer?.programs ?? null, zone, today);
    const block = answer?.programs ? sentBlock(open, answer.programs, zone, today) : null;
    const saved = notes.value[open.id] ?? null;
    return (
      <Stack key={open.id} gap="sm">
        <AppText variant="eyebrow" tone="muted">
          {shown.name}
        </AppText>
        <Card>
          <Stack gap="xs" accessible accessibilityLabel={block ? `${shown.spoken} ${block.summary} ${block.lines.join(' ')}` : shown.spoken}>
            <AppText>{shown.line}</AppText>
            {block ? (
              <>
                <AppText variant="caption" tone="muted">
                  {block.summary}
                </AppText>
                {block.lines.map((line, index) => (
                  <AppText key={index} style={{ fontVariant: ['tabular-nums'] }}>
                    {line}
                  </AppText>
                ))}
              </>
            ) : null}
          </Stack>
          {open.status === 'accepted' ? (
            <AppText variant="caption" tone="muted">
              {SENT_NOTE}
            </AppText>
          ) : null}
        </Card>
        {open.status === 'accepted' && open.traineeId ? (
          <>
            {noteStore ?? (
              notes.loaded ? (
                <PersonNoteCard
                  name={shown.name}
                  saved={saved}
                  draft={drafts[open.id] ?? saved ?? { note: '', reviewOn: null }}
                  today={today}
                  timezone={timezone ?? 'UTC'}
                  onDraft={(draft) => setDrafts((held) => ({ ...held, [open.id]: draft }))}
                  onSave={(next) => saveNote(open.id, next)}
                />
              ) : (
                <Card>
                  <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
                </Card>
              )
            )}
            {notes.saveFailed ? <SaveFailedNote /> : null}
            {notes.refused ? <AppText tone="danger" variant="caption" accessibilityRole="alert">{NOT_READ_NOTE}</AppText> : null}
            {recordStore ?? (record.loaded ? (
              <>
                <SentSinceCard
                  name={shown.name}
                  entries={record.value[open.id] ?? []}
                  programs={mine ?? undefined}
                  theirs={answer}
                  programsFailure={[programs.error, received.error, fromFriends.error]}
                  timezone={zone}
                  // Which programs are your own takes both lists, so either one failing stops the comparison.
                  onRetryPrograms={
                    (programs.error && !programs.data) || (received.error && !received.data) || (fromFriends.error && !fromFriends.data)
                      ? () => {
                          programs.refresh();
                          received.refresh();
                          fromFriends.refresh();
                        }
                      : null
                  }
                />
              </>
            ) : (
              <Card>
                <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
              </Card>
            ))}
            <AppButton title={`Send ${shown.name} a program`} variant="surface" onPress={() => startSend(open.traineeId)} />
            <AppButton title={`Stop training ${shown.name}`} variant="surface" disabled={action.busy} onPress={() => setEnding(open)} />
          </>
        ) : null}
        {open.status === 'pending' ? (
          <AppButton title={`Cancel request to ${shown.name}`} variant="surface" disabled={action.busy} onPress={() => setEnding(askedRow(open))} />
        ) : null}
      </Stack>
    );
  };

  const list = () => (
    <>
      {sending ? <AppText accessibilityRole="alert">Sending your program…</AppText> : null}
      {people.length === 0 ? (
        <StateCard title="Nobody yet" message={groups.incoming.length > 0 ? 'You are not training anyone yet.' : NO_PIPELINE_LINE} />
      ) : (
        <Card padded={false}>
          {people.map((row, index) => {
            const answer = answerFor(row);
            const shown = traineeListRow(row, answer?.programs ?? null, answer?.read ?? 'read', zone, today);
            return (
              <Stack
                key={row.id}
                gap="xs"
                style={{ borderBottomWidth: index === people.length - 1 ? 0 : 1, borderBottomColor: theme.colors.border }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={shown.spoken}
                  accessibilityState={{ expanded: openId === row.id }}
                  onPress={() => setOpenId((now) => (now === row.id ? null : row.id))}
                  style={{ padding: theme.spacing.md, minHeight: theme.sizes.touchTarget }}
                >
                  <FigureRow title={shown.name} value={shown.status} lines={[shown.line]} />
                </Pressable>
                {answer?.read === 'failed' ? (
                  <Stack style={{ paddingHorizontal: theme.spacing.md, paddingBottom: theme.spacing.md }}>
                    <InlineRetry failure={answer.failure}
                      message={`Couldn’t load the programs sent to ${shown.name}. Check your connection and try again.`}
                      label={`Retry ${shown.name}`}
                      onRetry={() => trainees.refreshOne(row.traineeId!)}
                    />
                  </Stack>
                ) : null}
              </Stack>
            );
          })}
        </Card>
      )}
      {accepted.length > askable.length ? (
        <AppText variant="caption" tone="muted" accessibilityRole="alert">
          {unreadableTraineesLine(accepted.length - askable.length)}
        </AppText>
      ) : null}
      {person()}
      <AppButton title="Send a program" onPress={() => startSend()} />
      <AppText variant="caption" tone="muted">
        Shows what will change or drop before it goes, and can go to several people.
      </AppText>
      <TrainerPeople
        groups={groups}
        userId={userId!}
        actions={actions}
        action={action}
        typed={typed}
        onTyped={setTyped}
        ending={ending}
        onEnding={setEnding}
        askedLines={askedLines}
      />
      {(groups.trainers.length > 0 || (received.data?.assignments.length ?? 0) > 0) && (
        <TrainerReceived
          assignments={received.data?.assignments ?? []}
          programs={programs.data?.programs}
          resources={resources}
          userId={userId!}
          timezone={timezone}
          openPrograms={openPrograms}
          action={switching}
          failure={[programs.error, received.error]}
          onRetry={() => {
            if (resources) void refreshProgramViews(resources);
          }}
        />
      )}
      {received.error && !received.data ? (
        <InlineRetry failure={received.error} message="The programs sent to you could not be read." onRetry={received.refresh} what="programs sent to you" />
      ) : null}
      {/* An accepted person who is open already shows these; with nobody accepted this is the only way to them. */}
      {open?.status === 'accepted' && open.traineeId ? null : (
        <>
          {noteStore}
          {recordStore}
        </>
      )}
      {deletes}
      <AppText variant="caption" tone="muted">
        {PIPELINE_NOTE}
      </AppText>
    </>
  );

  const sendView = () => (
    <Part
      reads={[programs, received, fromFriends]}
      // A saved friends' list that could not be read again may miss what has just arrived.
      ready={!!mine && !fromFriends.error}
      title="Couldn’t load your programs"
    >
      {() =>
        chosen ? (
          <>
            {notSent ? <Notice title="Send a program" message={notSent} /> : null}
            <ReviewAndSend
              program={chosen}
              trainees={accepted}
              ticked={ticked}
              results={byId}
              sending={sending}
              canSend={!!actions}
              onTick={tick}
              onSend={(recipients) => void send(recipients)}
              onBack={() => setChosenId(null)}
            />
          </>
        ) : (
          <>
            {notSent ? <Notice title="Send a program" message={notSent} /> : null}
            {nothingToSend ? <AppText accessibilityRole="alert">{nothingToSend}</AppText> : null}
            <PickProgram programs={mine!} onPick={pickProgram} openPrograms={openPrograms} />
          </>
        )
      }
    </Part>
  );

  return (
    <JoinedPage
      title={TRAINING_OTHERS_NAME}
      subtitle="Trial · trainers and trainees"
      onBack={sendOpen ? leaveSend : open ? () => setOpenId(null) : onBack}
      gate={gate}
      retrySwitch={retrySwitch}
      reads={reads}
      offExtra={deletes}
    >
      <Part reads={[relationships]} ready={listed} title="Couldn’t load your trainers and trainees">
        {() => (
          <>
            {askable.map((row) => (
              <TraineeReader key={row.traineeId} traineeId={row.traineeId!} gate={gate} report={trainees.report} />
            ))}
            {sendOpen ? sendView() : list()}
          </>
        )}
      </Part>
    </JoinedPage>
  );
}
