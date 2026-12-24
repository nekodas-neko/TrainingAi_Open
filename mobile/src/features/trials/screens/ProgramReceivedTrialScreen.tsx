import { useEffect, useRef, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { capitalize } from '@trainingai/shared/format/capitalize';
import { plural } from '@trainingai/shared/format/plural';
import { AppButton, AppText, Card, Notice, Skeleton, Stack, StateCard } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useUndo } from '../../../shared/ui/undo/UndoProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { activateProgramAction } from '../../programs/activation';
import { programSpec, type SavedProgram } from '../../workouts/data/models';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { useTrainingSync } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { FigureRow } from '../components/FigureRow';
import { InlineRetry } from '../components/InlineRetry';
import { JoinedPage } from '../components/JoinedPage';
import { Part } from '../components/Part';
import { WeekFitStrip } from '../components/WeekFitStrip';
import { programExerciseIdsSpec, type ProgramExerciseIds } from '../data/program-exercise-ids';
import { FOLLOW_NOTE, followRows, programSessionsSpec, sentWhen, type FollowRow } from '../data/programme-follow';
import { liftingReadSpec } from '../data/shared-reads';
import { assignedToMeSpec, type ReceivedAssignment } from '../data/trainer-models';
import { assignedDay, receivedFrom, receivedProgram } from '../data/trainer-view';
import type { TrialGate } from '../data/trial-state';
import { deadLettered } from '../../../core/sync/set-aside';
import { useTrialGateWithRetry } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { FIT_NOTE, USUAL_WEEKS, fitGroups, fitRows, trainedWeekdays, type FitRow } from '../data/week-fit';
import { NEW_LIST_MAX, idReadTargets, newsRows, type IdsByProgram, type NewsRow } from '../data/whats-new';

export const PROGRAM_RECEIVED_NAME = 'A program I was sent';

export const RECEIVED_NOTE = `Exercises are matched by the exercise itself, not its name. A day you train is one you finished a session on in at least ${USUAL_WEEKS} of the weeks counted. Only you see this; nothing goes back to your trainer.`;

/** An answer, a failed read, or nothing yet (still reading, or no longer read). */
type IdsOutcome = ProgramExerciseIds | 'failed' | null;
type IdsReport = (id: string, outcome: IdsOutcome, refresh: (() => void) | null) => void;

/**
 * One program's exercise ids (#4835). It reports the answer (or a failed read) up to the screen and hands over its
 * refresh, so one Retry reads again every program that failed. It paints nothing; the ids are held for this visit only.
 */
function IdsReader({ programId, gate, report }: { programId: string; gate: TrialGate; report: IdsReport }) {
  const read = useTrialResource(programExerciseIdsSpec(programId), gate);
  const failed = read.notFound || read.error !== null;
  const outcome: IdsOutcome = failed ? 'failed' : (read.data ?? null);
  const { refresh } = read;
  useEffect(() => {
    report(programId, outcome, refresh);
  }, [programId, outcome, refresh, report]);
  useEffect(() => () => report(programId, null, null), [programId, report]);
  return null;
}

/** The exercise ids of every program the match needs, and one call that reads them all again. */
function useExerciseIds(targets: readonly string[]) {
  const [outcomes, setOutcomes] = useState<Record<string, ProgramExerciseIds | 'failed'>>({});
  const refreshers = useRef(new Map<string, () => void>());
  const [report] = useState<IdsReport>(() => (id: string, outcome: IdsOutcome, refresh: (() => void) | null) => {
    if (refresh) refreshers.current.set(id, refresh);
    else refreshers.current.delete(id);
    setOutcomes((held) => {
      if (outcome === null) {
        if (!(id in held)) return held;
        const { [id]: _gone, ...rest } = held;
        return rest;
      }
      return held[id] === outcome ? held : { ...held, [id]: outcome };
    });
  });
  const ids: IdsByProgram = Object.fromEntries(Object.entries(outcomes).map(([id, outcome]) => [id, outcome === 'failed' ? undefined : outcome]));
  return {
    ids,
    reading: new Set(targets.filter((id) => !(id in outcomes))),
    report,
    refresh: () => {
      for (const again of refreshers.current.values()) again();
    },
  };
}

/** Sessions a week and the new exercises, from the same figures and words as What's new (#4833). */
function WhatIsNew({ row, onRetry }: { row: NewsRow; onRetry: () => void }) {
  const facts = row.facts!;
  const week = (n: number | null) => (n === null ? 'No days set' : String(n));
  const beside = facts.isActive
    ? 'This is your active program.'
    : facts.yours === undefined
      ? 'You have no active program to set it beside.'
      : `Yours now: ${facts.yours === null ? 'no days set' : facts.yours}`;
  const match = facts.match;
  let fresh: { value: string | null; lines: string[] } | null = null;
  if (match?.kind === 'matched') {
    const shown = match.fresh.slice(0, NEW_LIST_MAX);
    const more = match.fresh.length - shown.length;
    fresh = {
      value: String(match.fresh.length),
      lines: [
        `${match.already} of ${plural(match.total, 'exercise', 'exercises')} ${match.total === 1 ? 'is' : 'are'} in your active program already.`,
        ...(shown.length ? [`New to you: ${shown.join(', ')}${more > 0 ? `, and ${more} more` : ''}.`] : []),
      ],
    };
  } else if (match) {
    fresh = {
      value: null,
      lines: [`${capitalize(plural(match.total, 'exercise', 'exercises'))} in it. Which are in your active program: ${facts.reading ? 'still reading' : 'not on this phone yet'}.`],
    };
  }
  return (
    <>
      <FigureRow title="Sessions a week" value={week(facts.sessions)} lines={[beside]} label={`Sessions a week: ${week(facts.sessions)}. ${beside}`} />
      {fresh ? (
        <FigureRow title="New exercises" value={fresh.value} lines={fresh.lines} label={`New exercises: ${[fresh.value === null ? '' : `${fresh.value}.`, ...fresh.lines].filter(Boolean).join(' ')}`} />
      ) : null}
      {row.matchMissing ? (
        <InlineRetry message="Which exercises you already do could not be read. Check your connection and try again." what={`${row.title}, which exercises you already do`} onRetry={onRetry} />
      ) : null}
    </>
  );
}

/** Its weekdays beside the ones you train (#4852): the strip, then the scheduled days in two groups. */
function ItsDays({ fit, sessions, failed }: { fit: FitRow; sessions: number | null; failed: boolean }) {
  const groups = sessions ? fitGroups(fit.cells) : [];
  const mine = fit.trainedLine ?? (failed ? 'You trained: not read.' : 'You trained: reading your workouts…');
  return (
    <Stack gap="sm">
      <AppText variant="caption" tone="muted">
        ITS DAYS AND YOURS
      </AppText>
      <Stack gap="sm" accessible accessibilityLabel={`${fit.programLine} ${mine}`}>
        <WeekFitStrip cells={fit.cells} counted={fit.trainedLine !== null} />
        <AppText variant="caption" tone="muted">
          {fit.programLine}
        </AppText>
        <AppText variant="caption" tone="muted">
          {mine}
        </AppText>
      </Stack>
      {groups.map((group) => (
        <FigureRow key={group.key} title={group.days} value={group.verdict} label={group.spoken} />
      ))}
    </Stack>
  );
}

function ProgramCard({
  assignment,
  follow,
  offHere,
  timezone,
  today,
  children,
}: {
  assignment: ReceivedAssignment;
  follow: FollowRow;
  /** The program is on this phone and its copy is off. */
  offHere: boolean;
  timezone: string | undefined;
  today: string;
  children: React.ReactNode;
}) {
  const from = `From ${receivedFrom(assignment)} · sent ${sentWhen(assignedDay(assignment.assignedAt, timezone), today)}`;
  // One statement: a newer saved list can say on while this phone's own copy, which training uses, is still off.
  const state = !follow.active ? 'Switched off' : offHere ? 'Switched off on this phone' : 'Switched on';
  return (
    <Card>
      <Stack gap="md">
        <FigureRow title={assignment.name} value={state} lines={[from]} label={`${assignment.name}. ${state}. ${from}.`} />
        {follow.summary || follow.weeks.length > 0 ? (
          <Stack gap="xs" accessible accessibilityLabel={[follow.summary, ...follow.weeks.map((w) => w.text)].filter(Boolean).join('. ')}>
            {follow.summary ? <AppText variant="label">{follow.summary}</AppText> : null}
            {follow.weeks.map((week) => (
              <AppText key={week.weekStart} variant="caption" tone="muted">
                {week.text}
              </AppText>
            ))}
          </Stack>
        ) : null}
        {children}
      </Stack>
    </Card>
  );
}

/**
 * A program I was sent (#4612), trainee side only, the joined form of Program follow-through, What's new and Week fit.
 * One block for each program a trainer sent you: whether you follow it, what is new in it, how it fits your week, and
 * the switch. It reads your own received list, programs, finished sessions and exercise ids; nothing goes back to the
 * trainer. Switching one on is the programs screen's own action, Undo included.
 */
export function ProgramReceivedTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const userId = useAccountContext().dataReader?.userId ?? null;
  const sync = useTrainingSync();
  const { gate, retry: retrySwitch } = useTrialGateWithRetry('program-received', today);
  const received = useTrialResource(assignedToMeSpec, gate);
  const programs = useTrialResource(programSpec, gate);
  const lifts = useTrialResource(liftingReadSpec, gate);
  const finished = useTrialResource(programSessionsSpec, gate);
  const resolve = sync.store?.resolveProgramId.bind(sync.store);
  const assignments = received.data?.assignments ?? [];
  // A switch-on the server refused for good is still marked on in the phone's copy. It is not on, so the
  // card says so and offers the switch again (#5083).
  const waiting = sync.store?.pendingFor(programSpec.path) ?? [];
  const switches = waiting.filter((change) => change.kind === 'program_save' && change.program.isActive);
  const onItsWay = new Set(switches.filter((change) => !deadLettered(change)).map((change) => resolve!(change.targetId)));
  const refused = new Set(switches.filter(deadLettered).map((change) => resolve!(change.targetId)));
  const saved = programs.data?.programs.map((program) =>
    program.id && refused.has(program.id) && !onItsWay.has(program.id) ? { ...program, isActive: false } : program,
  );
  const targets = gate === 'on' && received.data && saved ? idReadTargets(assignments, saved, userId, resolve) : [];
  const exercises = useExerciseIds(targets);
  // The action lives here, not in a block: a second tap while one is sending does nothing.
  const action = useWorkoutAction();
  const undo = useUndo();
  const activate = (program: SavedProgram) => {
    const changes = programs.resources?.changes;
    if (!changes || action.busy) return;
    void action.run(async () => {
      try {
        await undo.perform(
          activateProgramAction(saved ?? [], program, async (item) => {
            await changes.saveProgram(item);
          }),
        );
      } catch (failure) {
        programs.refresh();
        throw failure;
      }
    });
  };

  // A change waiting to upload is newer than anything saved; otherwise whichever list the server answered last.
  const programsRead = programs.resources?.readAt(programSpec) ?? null;
  const receivedRead = received.resources?.readAt(assignedToMeSpec) ?? null;
  const phoneNewer =
    waiting.some((change) => !deadLettered(change))
      ? true
      : programsRead === null || receivedRead === null
        ? undefined
        : programsRead >= receivedRead;
  const follows = followRows(assignments, saved, userId, timezone ?? undefined, today, resolve, finished.data?.sessions, phoneNewer);
  const trained = lifts.data ? trainedWeekdays(lifts.data.sessions, today) : null;
  const fits = new Map(fitRows(assignments, saved, userId, trained, resolve).map((row) => [row.key, row]));
  const news = new Map(newsRows(assignments, saved, userId, resolve, exercises.ids, exercises.reading).map((row) => [row.key, row]));
  const liftsFailed = !lifts.data && lifts.error !== null;
  const finishedFailed = !finished.data && finished.error !== null;
  const reads = [received, programs, lifts, finished, { data: true, refresh: exercises.refresh }];

  return (
    <JoinedPage title={PROGRAM_RECEIVED_NAME} subtitle="Trial · trainer" onBack={onBack} gate={gate} retrySwitch={retrySwitch} reads={reads}>
      <Part reads={[received]} ready={!!received.data} title="Couldn’t load the programs sent to you">
        {() =>
          follows.length === 0 ? (
            <StateCard title="Nothing sent yet" message="When a trainer sends you a program, what is new in it and how it fits your week show here." />
          ) : (
            <>
              {targets.map((id) => (
                <IdsReader key={id} programId={id} gate={gate} report={exercises.report} />
              ))}
              {action.error ? <Notice title="Program" message={action.error} /> : null}
              {liftsFailed ? (
                <InlineRetry message="Your finished workouts could not be read, so no days are counted. Check your connection and try again." onRetry={lifts.refresh} what="your workouts" />
              ) : null}
              {finishedFailed && follows.some((row) => row.active) ? (
                <InlineRetry message="The sessions you finished against it could not be read. Check your connection and try again." onRetry={finished.refresh} what="your program sessions" />
              ) : null}
              {follows.map((follow) => {
                const assignment = assignments.find((row) => row.assignmentId === follow.key)!;
                const program = receivedProgram(saved, assignment, userId, resolve);
                const fit = fits.get(follow.key);
                const row = news.get(follow.key);
                return (
                  <ProgramCard key={follow.key} assignment={assignment} follow={follow} offHere={!!program && !program.isActive} timezone={timezone ?? undefined} today={today}>
                    {!saved ? (
                      programs.error && !programs.loading ? (
                        <InlineRetry message="Your programs could not be read, so what is in this one is not known." onRetry={programs.refresh} what={`${assignment.name}, your programs`} />
                      ) : (
                        <Skeleton style={{ height: theme.sizes.touchTarget }} />
                      )
                    ) : !program ? (
                      <InlineRetry
                        message="Not on this phone yet. It may still be arriving, or it may have been deleted."
                        what={`${assignment.name}, program`}
                        onRetry={() => {
                          received.refresh();
                          programs.refresh();
                        }}
                      />
                    ) : (
                      <>
                        {row?.facts ? <WhatIsNew row={row} onRetry={exercises.refresh} /> : null}
                        {fit ? <ItsDays fit={fit} sessions={trained?.sessions ?? null} failed={liftsFailed} /> : null}
                        {/* The phone's own copy too: a program never reads "Switched on" here with no way to switch it on. */}
                        {!follow.active || !program.isActive ? (
                          <AppButton title="Switch it on" accessibilityLabel={`Switch on ${assignment.name}`} busy={action.busy} onPress={() => activate(program)} />
                        ) : null}
                      </>
                    )}
                  </ProgramCard>
                );
              })}
              <AppText variant="caption" tone="muted">
                {RECEIVED_NOTE}
              </AppText>
              <AppText variant="caption" tone="muted">
                {FOLLOW_NOTE}
              </AppText>
              <AppText variant="caption" tone="muted">
                {FIT_NOTE}
              </AppText>
            </>
          )
        }
      </Part>
    </JoinedPage>
  );
}
