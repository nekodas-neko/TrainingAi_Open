import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppButton, AppText, Card, ConfirmationCard, Notice, PageLayout, Skeleton, Stack, StateCard } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { failureLine } from '../../../core/sync/clock';
import { assignable, ownPrograms } from '../../programs/send/assign-program';
import { PickProgram, ProgramChanges, WhatIsSent } from '../../programs/send/SendParts';
import { useSentRecorder } from '../../trials/data/useSentRecorder';
import { useWorkoutResource, useTrainingSync } from '../../workouts/data/WorkoutDataProvider';
import { programSpec } from '../../workouts/data/models';
import { ProgramLinkActions, sentLine, unansweredLine } from '../data/ProgramLinkActions';
import { friendshipWith } from '../data/friend-meals';
import { friendName, friendsSpec } from '../data/models';
import { friendProgramsSpec, programLinksSpec, receivedProgramIds, sendStanding } from '../data/program-links';

const noSubscribe = () => () => {};

/** Pick one of your own programs, read what will change, and send it to one friend who said yes. */
export function FriendSendProgramScreen({
  friendId,
  onBack,
  openPrograms,
}: {
  friendId: string;
  onBack: () => void;
  openPrograms: () => void;
}) {
  const { theme } = useTheme();
  const friends = useWorkoutResource(friendsSpec);
  const links = useWorkoutResource(programLinksSpec);
  const programs = useWorkoutResource(programSpec);
  const received = useWorkoutResource(friendProgramsSpec);
  const sync = useTrainingSync();
  const resources = programs.resources;
  const resolve = sync.store?.resolveProgramId;
  const actions = useMemo(
    () => (resources ? new ProgramLinkActions(resources, undefined, resolve) : null),
    [resources, resolve],
  );
  // A send to someone you train is kept in "what I sent", as one from Training others is.
  const recordSent = useSentRecorder();
  useSyncExternalStore(actions?.subscribe ?? noSubscribe, actions?.version ?? (() => 0));
  useEffect(() => void actions?.hydrate(), [actions]);
  // A program that arrived from someone else is not yours to send on. Both lists are read afresh, the
  // received one first, so the program list is never the newer of the two.
  useEffect(() => {
    if (!resources) return;
    void (async () => {
      resources.invalidate([friendProgramsSpec.path], undefined, { background: true });
      await resources.load(friendProgramsSpec);
      if (resources.state(friendProgramsSpec).error) return;
      resources.invalidate([programSpec.path], undefined, { background: true });
      await resources.load(programSpec);
    })();
  }, [resources]);

  const [chosenId, setChosenId] = useState<string | null>(null);
  // Named by its program, so a late refusal never shows under another one.
  const [refused, setRefused] = useState<{ programId: string | null; text: string } | null>(null);
  const [again, setAgain] = useState(false);

  const me = resources?.connection.userId ?? null;
  const friendship = friendshipWith(friends.data?.friendships, friendId);
  const name = friendship ? friendName(friendship) : 'your friend';
  const standing = sendStanding(links.data, me, friendId);
  const allowed = !!friendship && (standing?.state === 'accepted' || standing?.state === 'trainer');
  const mine =
    programs.data && received.data
      ? ownPrograms(programs.data.programs, me, receivedProgramIds(received.data, resolve))
      : null;
  // It may have uploaded since it was picked.
  const chosen =
    mine?.find((program) => program.id === chosenId) ??
    (chosenId && resolve ? mine?.find((program) => program.id === resolve(chosenId)) : undefined) ??
    null;
  const ready = chosen ? assignable(chosen) : null;
  const mark = chosen && actions ? actions.mark(friendId, chosen.id!) : undefined;

  const problem = refused && (!allowed || refused.programId === chosenId) ? refused.text : null;

  const pick = (id: string | null) => {
    setRefused(null);
    setAgain(false);
    setChosenId(id);
  };
  const send = (repeat: boolean) => {
    if (!actions || !chosen || !ready?.ok) return;
    setRefused(null);
    setAgain(false);
    const programId = chosen.id!;
    const trainee = standing?.state === 'trainer' ? standing.relationship : null;
    const sending = ready.body;
    void actions.send(friendId, name, programId, sending, repeat).then(
      (sent) => {
        if (sent && trainee) recordSent(trainee, sending, programId);
      },
      (error: unknown) => {
        setRefused({ programId: chosenId, text: error instanceof Error ? error.message : 'Couldn’t send that. Try again.' });
      },
    );
  };
  const retry = () => {
    friends.refresh();
    links.refresh();
    programs.refresh();
    received.refresh();
  };

  const waitingFor = [friends, links, programs, received].filter((read) => !read.data);
  // A saved received list that could not be read again may be missing what has just arrived.
  const failed = waitingFor.find((read) => read.error) ?? (received.error ? received : undefined);

  const body = () => {
    if (waitingFor.length || received.error) {
      return failed ? (
        <StateCard
          title="Couldn’t load your programs"
          message={failureLine(failed.error, 'Sending needs a connection. Check yours and retry.')}
          action="Retry"
          onAction={retry}
        />
      ) : (
        <Card>
          <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
        </Card>
      );
    }
    if (!allowed) {
      return <StateCard title="Can’t send a program" message={problem ?? `You can’t send ${name} programs at the moment.`} />;
    }
    if (!chosen) return <PickProgram programs={mine!} onPick={pick} openPrograms={openPrograms} />;
    return (
      <Stack>
        <ProgramChanges program={chosen} />
        {ready?.ok ? <WhatIsSent body={ready.body} into={name} /> : <AppText tone="muted">{ready?.reason ?? ''}</AppText>}
        {problem && <Notice title="Send a program" message={problem} />}
        {mark === 'sent' && (
          <AppText accessibilityLiveRegion="polite">{sentLine(name)}</AppText>
        )}
        {mark === 'unanswered' && <Notice title="Send a program" message={unansweredLine(name)} />}
        {ready?.ok &&
          (mark === 'sent' || mark === 'unanswered' ? (
            again ? (
              <ConfirmationCard
                title="Send it again?"
                message={mark === 'sent' ? `${name} gets a second copy.` : `If the first one arrived, ${name} gets a second copy.`}
                confirmLabel={`Send again to ${name}`}
                cancelLabel="Don’t send"
                onConfirm={() => send(true)}
                onCancel={() => setAgain(false)}
              />
            ) : (
              <AppButton title="Send again" variant="surface" accessibilityLabel={`Send ${chosen.name} to ${name} again`} onPress={() => setAgain(true)} />
            )
          ) : (
            <AppButton
              title={`Send to ${name}`}
              accessibilityLabel={`Send ${chosen.name} to ${name}`}
              busy={mark === 'sending'}
              disabled={mark === 'sending'}
              onPress={() => send(false)}
            />
          ))}
        <AppButton title="Back" accessibilityLabel="Back to your programs" variant="surface" onPress={() => pick(null)} />
      </Stack>
    );
  };

  return (
    <PageLayout title="Send a program" onBack={chosen ? () => pick(null) : onBack} scroll>
      {body()}
    </PageLayout>
  );
}
